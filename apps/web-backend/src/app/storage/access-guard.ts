import { createHash, timingSafeEqual } from 'node:crypto';
import type { RequestHandler } from 'express';
import { SERVER_ACCESS_CHALLENGE } from '@iptvnator/shared/interfaces';
import { isHostedWorkerRequest } from '../hosted-ingress';

/** Routes a browser must reach before it has a token. */
const PUBLIC_PATHS = new Set(['/', '/health', '/config.js', '/v1/instance']);

/**
 * Optional shared-token protection for every other route, including the
 * provider proxy routes. Tokens are compared as SHA-256 digests so the
 * comparison is constant-time regardless of length.
 */
export function createAccessGuard(
    token: string,
    acceptsDevice?: (token: string) => boolean,
    cloudflareAccess?: import('../cloudflare-access').CloudflareAccessCheck,
    hostedMode?: 'lan' | 'https' | 'proxy' | 'cloudflare'
): RequestHandler {
    const expected = digest(token);

    return async (req, res, next) => {
        const enrollment =
            hostedMode === 'cloudflare' &&
            ((req.method === 'POST' &&
                (req.path === '/v1/device-pairing/tv-oauth/start' ||
                    req.path === '/v1/device-pairing/tv-oauth/claim')) ||
                (req.method === 'GET' &&
                    req.path === '/v1/device-pairing/tv-oauth/callback' &&
                    !req.headers.origin));
        if (
            req.method === 'OPTIONS' ||
            PUBLIC_PATHS.has(req.path) ||
            enrollment
        ) {
            next();
            return;
        }
        const token = readBearerToken(req.get('authorization'));
        if (
            token &&
            ((!hostedMode && timingSafeEqual(digest(token), expected)) ||
                acceptsDevice?.(token))
        ) {
            next();
            return;
        }

        if (isHostedWorkerRequest(req) || (await cloudflareAccess?.(req))) {
            next();
            return;
        }

        res.status(401)
            .set('WWW-Authenticate', SERVER_ACCESS_CHALLENGE)
            .set('Access-Control-Expose-Headers', 'WWW-Authenticate')
            .json({
                message: 'This IPTVnator server requires an access token.',
                status: 401,
                code: 'unauthorized',
            });
    };
}

/**
 * `Bearer <token>`, scheme case-insensitive. Plain string scanning instead
 * of a regular expression keeps the cost linear in the header length.
 */
export function readBearerToken(header: string | undefined): string | null {
    const value = header?.trim() ?? '';
    const separator = value.indexOf(' ');
    if (separator < 0 || value.slice(0, separator).toLowerCase() !== 'bearer') {
        return null;
    }
    const token = value.slice(separator + 1).trim();
    return token ? token : null;
}

function digest(value: string): Buffer {
    return createHash('sha256').update(value).digest();
}

export function matchesAccessToken(
    header: string | undefined,
    expected: string
): boolean {
    const token = readBearerToken(header);
    return !!token && timingSafeEqual(digest(token), digest(expected));
}
