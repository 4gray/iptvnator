import type { IncomingMessage } from 'node:http';
import type { RequestHandler } from 'express';
import type { CloudflareAccessCheck } from './cloudflare-access';
import { hostedIngressOrigin } from './hosted-ingress';

const pairing = '/api/v1/device-pairing/tv-oauth/';
const library = /^\/api\/v1\/playlists(?:\/[a-zA-Z0-9._~%-]+)?$/;

function requestPath(request: IncomingMessage): string {
    return (request.url ?? '').split('?', 1)[0];
}

function requestedMethod(request: IncomingMessage): string | undefined {
    const method = request.headers['access-control-request-method'];
    return request.method === 'OPTIONS' && typeof method === 'string'
        ? method
        : request.method;
}

export function isTvOAuthEnrollment(request: IncomingMessage): boolean {
    const path = requestPath(request);
    const method = requestedMethod(request);
    return (
        (method === 'POST' &&
            (path === pairing + 'start' || path === pairing + 'claim')) ||
        (request.method === 'GET' &&
            !request.headers.origin &&
            path === pairing + 'callback')
    );
}

/** File-origin webOS clients may use only the device-authenticated library API. */
function isWebOsSupportedRoute(
    method: string | undefined,
    path: string
): boolean {
    const profiles = /^\/api\/v1\/profiles(?:\/[a-zA-Z0-9._~%-]+\/unlock)?$/;
    const profileRequest =
        (method === 'GET' && path === '/api/v1/profiles') ||
        (method === 'POST' && path.endsWith('/unlock') && profiles.test(path));
    const providerRequest =
        (method === 'POST' && path === '/api/provider-targets') ||
        (method === 'GET' &&
            (['/api/xtream', '/api/stalker', '/api/parse'].includes(path) ||
                /^\/api\/replies\/[A-Za-z0-9_-]{1,128}$/.test(path)));
    return (
        profileRequest ||
        providerRequest ||
        (method === 'POST' && path === '/api/v1/device-pairing/cloudflare') ||
        (method === 'GET' &&
            (path === '/api/v1/instance' ||
                library.test(path) ||
                /^\/api\/v1\/playlists\/[a-zA-Z0-9._~%-]+\/provider-meta$/.test(
                    path
                ))) ||
        (method === 'PUT' && library.test(path) && path !== '/api/v1/playlists')
    );
}

export function isWebOsHostedRequest(request: IncomingMessage): boolean {
    if (
        ![
            'null',
            'file://com.iptvnator.tv.prototype-webos',
            'file://com.iptvnator.tv.nightly-webos',
        ].includes(request.headers.origin ?? '')
    )
        return false;
    if (isTvOAuthEnrollment(request)) return true;

    const method = requestedMethod(request);
    const path = requestPath(request);
    const supported = isWebOsSupportedRoute(method, path);
    if (!supported) return false;
    if (request.method === 'OPTIONS') return true;

    // Browser cookies must not grant access to an unrelated opaque origin.
    const authorization = request.headers.authorization;
    return (
        typeof authorization === 'string' &&
        /^Bearer \S+$/i.test(authorization) &&
        (path === '/api/v1/instance' ||
            /^[A-Za-z0-9_-]{43}$/.test(
                String(request.headers['x-iptvnator-device-key'] ?? '')
            ))
    );
}

export function createHostedCloudflareAccess(
    origin: string,
    check: CloudflareAccessCheck
): RequestHandler {
    return async (request, response, next) => {
        if (
            hostedIngressOrigin(request) === origin &&
            (isTvOAuthEnrollment(request) ||
                (request.method === 'OPTIONS' &&
                    isWebOsHostedRequest(request)) ||
                (await check(request)))
        ) {
            next();
            return;
        }
        response.sendStatus(403);
    };
}
