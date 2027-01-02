import type { TvAccessSession } from '@iptvnator/tv/util';
import QRCode from 'qrcode';
import { secureFetch, securePkce } from './secure-fetch';
import { validateAccess } from './cloudflare-access-session';

const formFields = (fields: Record<string, string>) =>
    Object.entries(fields)
        .map(([k, v]) => encodeURIComponent(k) + '=' + encodeURIComponent(v))
        .join('&');

export class TvPairingExpiredError extends Error {
    constructor() {
        super('Pairing code expired or is no longer available.');
        this.name = 'TvPairingExpiredError';
    }
}
function httpsUrl(value: string) {
    const url = new URL(value);
    if (
        url.protocol !== 'https:' ||
        url.username ||
        url.password ||
        url.hash ||
        url.search
    )
        throw new Error('Enter a valid HTTPS server address.');
    return url;
}

function base64Url(bytes: Uint8Array) {
    return btoa(String.fromCharCode(...bytes))
        .replace(/\+/g, '-')
        .replace(/\//g, '_')
        .replace(/=+$/, '');
}

function requireApprovalOwner(signal: AbortSignal) {
    if (signal.aborted) throw new Error('Pairing cancelled.');
}

async function request(
    origin: string,
    url: string,
    signal: AbortSignal,
    body?: BodyInit,
    headers?: Record<string, string>
) {
    requireApprovalOwner(signal);
    const response = await secureFetch(
        url,
        {
            method: body === undefined ? 'GET' : 'POST',
            body,
            headers,
            signal,
            cache: 'no-store',
            redirect: 'error',
        },
        origin
    );
    requireApprovalOwner(signal);
    if (!response.ok) {
        if (
            response.status === 404 &&
            new URL(url).pathname === '/api/v1/device-pairing/tv-oauth/claim'
        )
            throw new TvPairingExpiredError();
        throw new Error(
            `Pairing ${new URL(url).pathname} failed (HTTP ${response.status}).`
        );
    }
    const result = await response.json();
    requireApprovalOwner(signal);
    return result;
}

function jsonRequest(
    origin: string,
    url: string,
    signal: AbortSignal,
    data: unknown
) {
    return request(origin, url, signal, JSON.stringify(data), {
        'Content-Type': 'application/json',
    });
}

function waitToPoll(signal: AbortSignal, deadline: number) {
    return new Promise<void>((resolve, reject) => {
        if (signal.aborted) {
            reject(new Error('Pairing cancelled.'));
            return;
        }
        const cancel = () => {
            clearTimeout(timer);
            reject(new Error('Pairing cancelled.'));
        };
        const timer = setTimeout(
            () => {
                signal.removeEventListener('abort', cancel);
                resolve();
            },
            Math.min(4000, Math.max(0, deadline - Date.now()))
        );
        signal.addEventListener('abort', cancel, { once: true });
    });
}

async function waitForApproval(
    origin: string,
    relay: string,
    state: string,
    proof: string,
    deadline: number,
    signal: AbortSignal
) {
    const key = /^[A-Za-z0-9_-]{43}$/;
    while (Date.now() < deadline) {
        const canPoll = deadline - Date.now() > 4000;
        await waitToPoll(signal, deadline);
        if (!canPoll || Date.now() >= deadline) break;
        const result = await jsonRequest(origin, relay + '/claim', signal, {
            state,
            proof,
        });
        if (result.status === 'pending') continue;
        if (
            result.status !== 'authorized' ||
            typeof result.code !== 'string' ||
            !key.test(result.inviteId)
        )
            throw new Error('Invalid TV authorization response.');
        return {
            code: result.code as string,
            inviteId: result.inviteId as string,
        };
    }
    throw new TvPairingExpiredError();
}

async function verifiedTokenEndpoint(origin: string, signal: AbortSignal) {
    const metadata = await request(
        origin,
        origin + '/.well-known/oauth-authorization-server',
        signal
    );
    const issuer = httpsUrl(metadata.issuer);
    if (
        issuer.origin !== origin &&
        (issuer.port ||
            !/^[a-z0-9-]+\.cloudflareaccess\.com$/.test(issuer.hostname))
    )
        throw new Error('Unrecognized Cloudflare Access issuer.');
    function endpoint(value: string) {
        const url = httpsUrl(value);
        if (url.origin !== origin && url.origin !== issuer.origin)
            throw new Error('Unrecognized Cloudflare Access endpoint.');
        return url;
    }
    endpoint(metadata.authorization_endpoint);
    const tokenEndpoint = endpoint(metadata.token_endpoint);
    return tokenEndpoint;
}

async function createProof(signal: AbortSignal) {
    let verifier: string;
    let challenge: string;
    if (!crypto.subtle) {
        const proof = await securePkce(signal);
        verifier = proof.verifier;
        challenge = proof.challenge;
    } else {
        verifier = base64Url(crypto.getRandomValues(new Uint8Array(32)));
        challenge = base64Url(
            new Uint8Array(
                await crypto.subtle.digest(
                    'SHA-256',
                    new TextEncoder().encode(verifier)
                )
            )
        );
    }
    return { verifier, challenge };
}

async function verifyApprovedInstance(
    origin: string,
    accessToken: string,
    signal: AbortSignal
) {
    const instance = await request(
        origin,
        origin + '/api/v1/instance',
        signal,
        undefined,
        {
            Authorization: `Bearer ${accessToken}`,
        }
    );
    if (
        instance.service !== 'iptvnator' ||
        instance.apiVersion !== 1 ||
        instance.storage !== 'server' ||
        typeof instance.instanceId !== 'string' ||
        !instance.instanceId
    )
        throw new Error('The tunnel did not return an IPTVnator library.');
    return instance.instanceId as string;
}

async function confirmDevice(
    next: TvAccessSession,
    inviteId: string,
    signal: AbortSignal
) {
    const { origin, instanceId, deviceKey, accessToken } = next;
    if (signal.aborted) throw new DOMException('Cancelled.', 'AbortError');
    const registration = await secureFetch(
        origin + '/api/v1/device-pairing/cloudflare',
        {
            method: 'POST',
            redirect: 'error',
            cache: 'no-store',
            signal,
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${accessToken}`,
                'X-IPTVnator-Device-Key': deviceKey,
                'X-IPTVnator-Instance-Id': instanceId,
            },
            body: JSON.stringify({ inviteId, name: 'IPTVnator TV' }),
        },
        origin
    );
    if (registration.status !== 204)
        throw new Error(
            `TV registration failed (HTTP ${registration.status}).`
        );
    if (signal.aborted) throw new DOMException('Cancelled.', 'AbortError');
}

function validateGrant(grant: Record<string, unknown>) {
    if (
        typeof grant.access_token !== 'string' ||
        !grant.access_token ||
        typeof grant.refresh_token !== 'string' ||
        !grant.refresh_token ||
        typeof grant.expires_in !== 'number' ||
        !Number.isFinite(grant.expires_in) ||
        grant.expires_in <= 0
    )
        throw new Error(
            'Cloudflare Access did not provide a renewable TV session.'
        );
}

async function authorize(
    address: string,
    signal: AbortSignal,
    showQr: (image: string, deadline: number) => void,
    previous?: TvAccessSession
) {
    requireApprovalOwner(signal);
    const { origin } = httpsUrl(address);
    const relay = origin + '/api/v1/device-pairing/tv-oauth';
    const tokenEndpoint = await verifiedTokenEndpoint(origin, signal);
    const { verifier, challenge } = await createProof(signal);
    const { state, proof, expiresAt, clientId, redirectUri } =
        await jsonRequest(origin, relay + '/start', signal, {
            codeChallenge: challenge,
            callbackMode: 'android',
        });
    if (redirectUri !== 'org.tvshell.iptvnator://oauth/callback')
        throw new Error(
            'The server does not support phone return for TV sign-in.'
        );
    const callback = redirectUri;
    if (typeof clientId !== 'string' || !clientId)
        throw new Error('The server did not register the TV OAuth client.');
    const key = /^[A-Za-z0-9_-]{43}$/;
    if (
        typeof state !== 'string' ||
        !key.test(state) ||
        typeof proof !== 'string' ||
        !key.test(proof) ||
        !Number.isFinite(expiresAt) ||
        expiresAt <= Date.now()
    )
        throw new Error('Invalid TV pairing request.');
    const phoneLink = origin + '/approve-tv#' + state;
    // A server clock ahead of this TV can put a fresh code beyond the local
    // five-minute window. Cap polling here. The server enforces its own expiry.
    const deadline = Math.min(expiresAt, Date.now() + 300_000);
    const image = await QRCode.toDataURL(phoneLink, { width: 420, margin: 4 });
    requireApprovalOwner(signal);
    showQr(image, deadline);
    const result = await waitForApproval(
        origin,
        relay,
        state,
        proof,
        deadline,
        signal
    );
    const grant = await request(
        origin,
        tokenEndpoint.href,
        signal,
        formFields({
            grant_type: 'authorization_code',
            client_id: clientId,
            code: result.code,
            code_verifier: verifier,
            redirect_uri: callback,
            resource: origin,
        }),
        {
            'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
        }
    );
    validateGrant(grant);
    const instanceId = await verifyApprovedInstance(
        origin,
        grant.access_token,
        signal
    );
    if (previous && instanceId !== previous.instanceId)
        throw new Error('The verified server identity changed.');
    const next = {
        origin,
        deviceKey:
            previous?.deviceKey ??
            base64Url(crypto.getRandomValues(new Uint8Array(32))),
        instanceId,
        clientId,
        provider: tokenEndpoint.href,
        accessToken: grant.access_token,
        refreshToken: grant.refresh_token,
        expiresAt: Date.now() + grant.expires_in * 1000,
    } satisfies TvAccessSession;
    validateAccess(next, origin, instanceId);
    // Empty invite only checks an existing device, and cannot un-revoke it.
    await confirmDevice(next, previous ? '' : result.inviteId, signal);
    return next;
}

export async function authorizeTv(
    address: string,
    signal: AbortSignal,
    showQr: (image: string, deadline: number) => void
) {
    return authorize(address, signal, showQr);
}

/** Fresh browser approval for an already-paired device; never enrolls a new key. */
export async function reauthorizeCloudflareTv(
    previous: TvAccessSession,
    signal: AbortSignal,
    showQr: (image: string, deadline: number) => void
) {
    const captured = { ...previous };
    validateAccess(captured, captured.origin, captured.instanceId);
    return authorize(captured.origin, signal, showQr, captured);
}
