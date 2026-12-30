import type { LibrarySettings, TvAccessSession } from '@iptvnator/tv/util';
import { secureFetch } from './secure-fetch';
import { tvLog } from './tv-log';
import { LibraryError } from './library-error';

const opaque = /^[A-Za-z0-9_-]{43}$/;
const secret = (s: unknown): s is string =>
    typeof s === 'string' &&
    s.length > 0 &&
    s.length <= 16384 &&
    !/[\r\n]/.test(s);
function cleanHttps(url: URL) {
    return (
        url.protocol === 'https:' &&
        !url.username &&
        !url.password &&
        !url.hash &&
        !url.search
    );
}
function allowedIssuer(issuer: URL, origin: string) {
    return (
        cleanHttps(issuer) &&
        (issuer.origin === origin ||
            (!issuer.port &&
                /^[a-z0-9-]+\.cloudflareaccess\.com$/.test(issuer.hostname)))
    );
}
export function validateAccess(
    access: TvAccessSession,
    backend: string,
    instanceId: string
) {
    const server = new URL(backend),
        issuer = new URL(access.provider);
    if (
        !cleanHttps(server) ||
        server.origin !== access.origin ||
        access.instanceId !== instanceId ||
        !instanceId ||
        !opaque.test(access.deviceKey) ||
        !allowedIssuer(issuer, access.origin) ||
        !secret(access.clientId) ||
        !secret(access.accessToken) ||
        !secret(access.refreshToken) ||
        !Number.isFinite(access.expiresAt)
    )
        throw new Error(
            'Cloudflare connection does not match the verified server. Pair again.'
        );
    return access;
}
/** Stable pairing binding, independent of rotating OAuth tokens. */
export function libraryCredentialKey(
    library?: Pick<LibrarySettings, 'token' | 'access'>
) {
    return library?.access
        ? 'cloudflare:' + library.access.deviceKey
        : library?.token;
}

export class CloudflareRenewalError extends LibraryError {
    constructor(
        message: string,
        status?: number,
        readonly reauthorizationRequired = false
    ) {
        super(message, status);
    }
}

const oauthErrorCodes = [
    'invalid_request',
    'invalid_client',
    'invalid_grant',
    'unauthorized_client',
    'unsupported_grant_type',
    'invalid_scope',
    'server_error',
    'temporarily_unavailable',
];
async function issuerRefusal(response: Response) {
    let code: string | undefined;
    try {
        const grant = (await response.json()) as { error?: unknown } | null;
        if (
            typeof grant?.error === 'string' &&
            oauthErrorCodes.includes(grant.error)
        )
            code = grant.error;
    } catch {
        /* malformed or empty issuer error: never expose its body */
    }
    tvLog().warn(
        'authorization',
        `Cloudflare renewal refused (HTTP ${response.status}${code ? ', ' + code : ''}).`
    );
    const reauthorizationRequired =
        code === 'invalid_grant' ||
        (!code && (response.status === 400 || response.status === 401));
    return new CloudflareRenewalError(
        reauthorizationRequired
            ? 'Cloudflare session expired. Sign in again to restore this connection.'
            : 'Cloudflare could not renew this connection. Retry in a moment.',
        response.status,
        reauthorizationRequired
    );
}

type Writer = (
    previous: TvAccessSession,
    next: TvAccessSession
) => Promise<void>;
let writer: Writer | undefined;
const pending = new Map<string, Promise<TvAccessSession>>();
const epochs = new Map<string, number>();
const renewed = new Map<string, TvAccessSession>();
const refused = new Map<
    string,
    { access: TvAccessSession; until: number; error: CloudflareRenewalError }
>();
const refusalBackoffMs = 30000;
const unsaved = new Map<
    string,
    { previous: TvAccessSession; next: TvAccessSession; writer: Writer }
>();
export function subscribeAccessRenewal(next: Writer) {
    writer = next;
    return () => {
        if (writer === next) {
            writer = undefined;
            renewed.clear();
            refused.clear();
            unsaved.clear();
            pending.clear();
            epochs.clear();
        }
    };
}
const binding = (s: TvAccessSession) =>
    JSON.stringify([
        s.origin,
        s.instanceId,
        s.deviceKey,
        s.provider,
        s.clientId,
    ]);
const renewalEpoch = (key: string) => epochs.get(key) ?? 0;
/** Existing catalogue clients retain their original approved issuer and client.
 * Follow the committed grant across reauthorization and later rotations. */
function rememberGrant(previous: TvAccessSession, next: TvAccessSession) {
    const key = binding(previous);
    for (const [client, saved] of renewed)
        if (binding(saved) === key) renewed.set(client, next);
    renewed.set(key, next);
    renewed.set(binding(next), next);
}
/** A durably reauthorized, same-device session retires older in-flight grants. */
export function retireAccessRenewal(
    previous: TvAccessSession,
    next: TvAccessSession
) {
    const key = binding(previous);
    epochs.set(key, renewalEpoch(key) + 1);
    pending.delete(key);
    rememberGrant(previous, next);
    refused.delete(key);
    unsaved.delete(key);
}
const body = (fields: Record<string, string>) =>
    Object.entries(fields)
        .map(([k, v]) => encodeURIComponent(k) + '=' + encodeURIComponent(v))
        .join('&');
/** OAuth response fields are untrusted; never include a grant or issuer body in logs. */
function grantSession(previous: TvAccessSession, value: unknown) {
    const grant = value as Record<string, unknown> | null;
    if (!grant || typeof grant !== 'object' || Array.isArray(grant))
        throw new CloudflareRenewalError(
            'Invalid Cloudflare renewal response.'
        );
    const raw = grant.expires_in;
    const seconds =
        typeof raw === 'string' && /^[1-9][0-9]{0,7}$/.test(raw)
            ? Number(raw)
            : raw;
    if (
        !secret(grant.access_token) ||
        typeof seconds !== 'number' ||
        !Number.isSafeInteger(seconds) ||
        seconds <= 0 ||
        seconds > 86400 * 30 ||
        (grant.refresh_token !== undefined && !secret(grant.refresh_token)) ||
        (grant.token_type !== undefined &&
            (typeof grant.token_type !== 'string' ||
                grant.token_type.toLowerCase() !== 'bearer'))
    )
        throw new CloudflareRenewalError(
            'Invalid Cloudflare renewal response.'
        );
    return {
        ...previous,
        accessToken: grant.access_token,
        refreshToken:
            grant.refresh_token === undefined
                ? previous.refreshToken
                : grant.refresh_token,
        expiresAt: Date.now() + seconds * 1000,
    } satisfies TvAccessSession;
}
async function persistGrant(
    previous: TvAccessSession,
    next: TvAccessSession,
    save: Writer,
    epoch: number
) {
    const key = binding(previous);
    if (writer !== save || renewalEpoch(key) !== epoch)
        throw new Error('TV connection changed while renewing.');
    unsaved.set(key, { previous, next, writer: save });
    try {
        await save(previous, next);
    } catch {
        tvLog().warn(
            'authorization',
            'Cloudflare renewed; saving the device session failed.'
        );
        throw new CloudflareRenewalError(
            'Cloudflare renewal could not be saved. Retry the connection.'
        );
    }
    if (writer !== save || renewalEpoch(key) !== epoch)
        throw new Error('TV connection changed while renewing.');
    unsaved.delete(key);
    rememberGrant(previous, next);
    refused.delete(key);
    tvLog().info(
        'authorization',
        'Cloudflare device session renewed and saved.'
    );
    return next;
}
async function renew(previous: TvAccessSession): Promise<TvAccessSession> {
    const save = writer;
    if (!save) throw new Error('TV connection storage unavailable.');
    const key = binding(previous),
        epoch = renewalEpoch(key);
    const held = unsaved.get(key);
    // A verified rotated grant must be saved before another network refresh.
    // Retry storage only; never replay a potentially consumed refresh token.
    if (held) {
        if (
            held.writer !== save ||
            held.previous.refreshToken !== previous.refreshToken ||
            held.previous.accessToken !== previous.accessToken
        )
            throw new Error('TV connection changed while renewing.');
        return persistGrant(held.previous, held.next, save, epoch);
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 30000);
    try {
        const response = await secureFetch(
            previous.provider,
            {
                method: 'POST',
                signal: controller.signal,
                headers: {
                    'Content-Type':
                        'application/x-www-form-urlencoded;charset=UTF-8',
                },
                body: body({
                    grant_type: 'refresh_token',
                    client_id: previous.clientId,
                    refresh_token: previous.refreshToken,
                    resource: previous.origin,
                }),
            },
            previous.origin
        );
        if (!response.ok) {
            const error = await issuerRefusal(response);
            if (writer === save && renewalEpoch(key) === epoch) {
                refused.set(key, {
                    access: previous,
                    error,
                    until: Date.now() + refusalBackoffMs,
                });
            }
            throw error;
        }
        let next: TvAccessSession;
        try {
            next = grantSession(previous, await response.json());
        } catch {
            tvLog().warn(
                'authorization',
                'Cloudflare renewal reply did not match the token schema.'
            );
            throw new CloudflareRenewalError(
                'Invalid Cloudflare renewal response.'
            );
        }
        return await persistGrant(previous, next, save, epoch);
    } finally {
        clearTimeout(timer);
    }
}
export async function accessFor(
    access: TvAccessSession,
    backend: string,
    instanceId: string,
    signal: AbortSignal
) {
    validateAccess(access, backend, instanceId);
    if (signal.aborted) throw new DOMException('Cancelled.', 'AbortError');
    // A newer grant can have a shorter lifetime than a retired one.
    const current = renewed.get(binding(access)) ?? access;
    const key = binding(current);
    if (current.expiresAt > Date.now() + 5000) return current;
    const refusal = refused.get(key);
    if (refusal) {
        if (
            refusal.until > Date.now() &&
            refusal.access.refreshToken === current.refreshToken &&
            refusal.access.accessToken === current.accessToken &&
            refusal.access.expiresAt === current.expiresAt
        )
            throw refusal.error;
        refused.delete(key);
    }
    let job = pending.get(key);
    if (!job) {
        job = renew(current);
        pending.set(key, job);
    }
    try {
        const next = await job;
        if (signal.aborted) throw new DOMException('Cancelled.', 'AbortError');
        return next;
    } finally {
        if (pending.get(key) === job) pending.delete(key);
    }
}
