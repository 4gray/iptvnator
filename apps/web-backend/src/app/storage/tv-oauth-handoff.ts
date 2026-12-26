import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { Router } from 'express';
import type { CloudflareAccessCheck } from '../cloudflare-access';
import { hostedIngressOrigin } from '../hosted-ingress';
import type { DevicePairingStore } from './device-pairing-store';

const lifetimeMs = 5 * 60_000;
const capacity = 64;
const androidRedirectUri = 'org.tvshell.iptvnator://oauth/callback';
const randomKey = () => randomBytes(32).toString('base64url');
const keyPattern = /^[A-Za-z0-9_-]{43}$/;
const digest = (value: string) => createHash('sha256').update(value).digest();

type Enrollment = {
    expiresAt: number;
    proofHash: Buffer;
    code?: string;
    inviteId?: string;
    authorization?: string;
    callbackMode: 'https' | 'android';
};

export function createTvOAuthHandoff(now = Date.now) {
    const pending = new Map<string, Enrollment>();

    function find(state: unknown) {
        if (typeof state !== 'string' || !keyPattern.test(state)) return;
        const entry = pending.get(state);
        if (!entry || entry.expiresAt <= now()) {
            pending.delete(state);
            return;
        }
        return entry;
    }

    return {
        start(callbackMode: 'https' | 'android' = 'https') {
            for (const state of pending.keys()) find(state);
            if (pending.size >= capacity) return;
            const state = randomKey();
            const proof = randomKey();
            const expiresAt = now() + lifetimeMs;
            pending.set(state, {
                expiresAt,
                proofHash: digest(proof),
                callbackMode,
            });
            return { state, proof, expiresAt };
        },
        setAuthorization(state: string, authorization: string) {
            const entry = find(state);
            if (entry) entry.authorization = authorization;
        },
        request(state: unknown) {
            const entry = find(state);
            if (!entry?.authorization) return;
            return {
                authorize: entry.authorization,
                expiresAt: entry.expiresAt,
            };
        },
        cancel(state: string) {
            pending.delete(state);
        },
        approve(state: unknown, issueInvite: () => string | undefined) {
            const entry = find(state);
            if (!entry) return 404;
            if (entry.inviteId) return 204;
            const inviteId = issueInvite();
            if (!inviteId) return 429;
            entry.inviteId = inviteId;
            return 204;
        },
        authorize(
            state: unknown,
            code: unknown,
            mode: 'https' | 'android' = 'https'
        ) {
            const entry = find(state);
            if (
                !entry ||
                entry.callbackMode !== mode ||
                (mode === 'android' && !entry.inviteId) ||
                entry.code ||
                typeof code !== 'string' ||
                !code.length ||
                code.length > 8192
            )
                return false;
            entry.code = code;
            return true;
        },
        claim(state: unknown, proof: unknown) {
            const entry = find(state);
            if (
                typeof state !== 'string' ||
                !entry ||
                typeof proof !== 'string' ||
                !keyPattern.test(proof) ||
                !timingSafeEqual(entry.proofHash, digest(proof))
            )
                return;
            if (!entry.code || !entry.inviteId)
                return { status: 'pending' } as const;
            pending.delete(state);
            return {
                status: 'authorized',
                code: entry.code,
                inviteId: entry.inviteId,
            } as const;
        },
    };
}

type OAuthClient = { clientId: string; authorizationEndpoint?: string };
function oauthRegistrationEndpoints(
    origin: string,
    issuerValue: string,
    registrationValue: string
): { issuer: URL; registration: URL } {
    const issuer = new URL(issuerValue);
    const registration = new URL(registrationValue);
    const trustedIssuer =
        issuer.origin === origin ||
        (!issuer.port &&
            /^[a-z0-9-]+[.]cloudflareaccess[.]com$/.test(issuer.hostname));
    if (
        !trustedIssuer ||
        issuer.protocol !== 'https:' ||
        issuer.username ||
        issuer.password ||
        registration.protocol !== 'https:' ||
        registration.username ||
        registration.password ||
        registration.hash ||
        (registration.origin !== issuer.origin &&
            registration.origin !== origin)
    )
        throw new Error('Unexpected OAuth registration endpoint');
    return { issuer, registration };
}

function oauthAuthorizationEndpoint(
    origin: string,
    issuerOrigin: string,
    authorizationValue: unknown
): string | undefined {
    let authorizationEndpoint: string | undefined;
    if (typeof authorizationValue === 'string') {
        const authorization = new URL(authorizationValue);
        if (
            authorization.protocol !== 'https:' ||
            authorization.username ||
            authorization.password ||
            authorization.hash ||
            (authorization.origin !== issuerOrigin &&
                authorization.origin !== origin)
        )
            throw new Error('Unexpected OAuth authorization endpoint');
        authorizationEndpoint = authorization.href;
    }
    return authorizationEndpoint;
}

async function registerTvOAuthClient(
    origin: string,
    redirectUri: string
): Promise<OAuthClient> {
    const discovery = await fetch(
        origin + '/.well-known/oauth-authorization-server',
        {
            redirect: 'error',
            signal: AbortSignal.timeout(8000),
        }
    );
    if (!discovery.ok) throw new Error('OAuth discovery failed');
    const metadata = (await discovery.json()) as {
        issuer?: unknown;
        registration_endpoint?: unknown;
        authorization_endpoint?: unknown;
    } | null;
    if (
        typeof metadata?.issuer !== 'string' ||
        typeof metadata.registration_endpoint !== 'string'
    )
        throw new Error('Cloudflare OAuth discovery is incomplete');
    const { issuer, registration } = oauthRegistrationEndpoints(
        origin,
        metadata.issuer,
        metadata.registration_endpoint
    );
    const authorizationEndpoint = oauthAuthorizationEndpoint(
        origin,
        issuer.origin,
        metadata.authorization_endpoint
    );
    const response = await fetch(registration, {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(8000),
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            client_name: 'IPTVnator for TV',
            redirect_uris: [redirectUri],
            grant_types: ['authorization_code', 'refresh_token'],
            response_types: ['code'],
            token_endpoint_auth_method: 'none',
        }),
    });
    if (!response.ok) throw new Error('OAuth client registration failed');
    const client = ((await response.json()) as { client_id?: unknown } | null)
        ?.client_id;
    if (typeof client !== 'string' || !client || client.length > 2048)
        throw new Error('Invalid OAuth client registration');
    return { clientId: client, authorizationEndpoint };
}

function createOAuthClientResolver() {
    const clients = new Map<string, Promise<OAuthClient>>();
    return function oauthClient(origin: string, redirectUri: string) {
        const key = JSON.stringify([origin, redirectUri]);
        let client = clients.get(key);
        if (!client) {
            client = registerTvOAuthClient(origin, redirectUri).catch(
                (error: unknown) => {
                    clients.delete(key);
                    throw error;
                }
            );
            clients.set(key, client);
        }
        return client;
    };
}

function mountOAuthClaimRoutes(
    router: Router,
    handoff: ReturnType<typeof createTvOAuthHandoff>
) {
    router.get('/device-pairing/tv-oauth/callback', (req, res) => {
        const accepted = handoff.authorize(req.query.state, req.query.code);
        res.set('Referrer-Policy', 'no-referrer')
            .status(accepted ? 200 : 400)
            .type('text/plain')
            .send(
                accepted
                    ? 'Authorization sent. Return to your TV.'
                    : 'Pairing expired or was already used.'
            );
    });
    router.post('/device-pairing/tv-oauth/claim', (req, res) => {
        const result = handoff.claim(req.body?.state, req.body?.proof);
        if (result) res.json(result);
        else res.sendStatus(404);
    });
}

/** Transfers only the authorization code. The TV retains its PKCE verifier. */
export function mountTvOAuthHandoff(
    router: Router,
    store: DevicePairingStore,
    instanceId: string,
    check: CloudflareAccessCheck
) {
    const handoff = createTvOAuthHandoff();
    const oauthClient = createOAuthClientResolver();
    router.post('/device-pairing/tv-oauth/start', async (req, res) => {
        const origin = hostedIngressOrigin(req);
        if (!origin) {
            res.sendStatus(403);
            return;
        }
        const callbackMode = req.body?.callbackMode ?? 'https';
        if (
            !['https', 'android'].includes(callbackMode) ||
            (callbackMode === 'android' &&
                req.body?.codeChallenge === undefined)
        ) {
            res.sendStatus(400);
            return;
        }
        const redirectUri =
            callbackMode === 'android'
                ? androidRedirectUri
                : origin + '/api/v1/device-pairing/tv-oauth/callback';
        const challenge = req.body?.codeChallenge;
        if (
            challenge !== undefined &&
            (typeof challenge !== 'string' || !keyPattern.test(challenge))
        ) {
            res.sendStatus(400);
            return;
        }
        const enrollment = handoff.start(callbackMode);
        if (!enrollment) {
            res.sendStatus(429);
            return;
        }
        try {
            const client = await oauthClient(origin, redirectUri);
            if (challenge) {
                if (!client.authorizationEndpoint)
                    throw new Error('Authorization endpoint missing');
                const authorization = new URL(client.authorizationEndpoint);
                const values = {
                    response_type: 'code',
                    client_id: client.clientId,
                    redirect_uri: redirectUri,
                    resource: origin,
                    state: enrollment.state,
                    code_challenge: challenge,
                    code_challenge_method: 'S256',
                };
                for (const [name, value] of Object.entries(values))
                    authorization.searchParams.set(name, value);
                handoff.setAuthorization(enrollment.state, authorization.href);
            }
            res.status(201).json({
                ...enrollment,
                clientId: client.clientId,
                redirectUri,
            });
        } catch {
            handoff.cancel(enrollment.state);
            res.status(502).json({
                message: 'Cloudflare rejected TV OAuth registration.',
            });
        }
    });
    router.post('/device-pairing/tv-oauth/request', async (req, res) => {
        const origin = hostedIngressOrigin(req);
        const key = req.get('X-IPTVnator-Device-Key');
        if (!origin || !key || !keyPattern.test(key) || !(await check(req))) {
            res.sendStatus(403);
            return;
        }
        if (req.get('X-IPTVnator-Instance-Id') !== instanceId) {
            res.sendStatus(409);
            return;
        }
        if (!store.cloudflareApprover(key)) {
            res.sendStatus(403);
            return;
        }
        const request = handoff.request(req.body?.state);
        if (request) res.json(request);
        else res.sendStatus(404);
    });
    router.post('/device-pairing/tv-oauth/approve', async (req, res) => {
        const origin = hostedIngressOrigin(req);
        const key = req.get('X-IPTVnator-Device-Key');
        if (!origin || !key || !keyPattern.test(key) || !(await check(req))) {
            res.sendStatus(403);
            return;
        }
        if (req.get('X-IPTVnator-Instance-Id') !== instanceId) {
            res.sendStatus(409);
            return;
        }
        const approver = store.cloudflareApprover(key);
        if (!approver) {
            res.sendStatus(403);
            return;
        }
        const status = handoff.approve(
            req.body?.state,
            () => store.invite(origin, true, approver)?.inviteId
        );
        res.sendStatus(status);
    });
    router.post('/device-pairing/tv-oauth/complete', async (req, res) => {
        const origin = hostedIngressOrigin(req);
        const key = req.get('X-IPTVnator-Device-Key');
        if (!origin || !key || !keyPattern.test(key) || !(await check(req))) {
            res.sendStatus(403);
            return;
        }
        if (req.get('X-IPTVnator-Instance-Id') !== instanceId) {
            res.sendStatus(409);
            return;
        }
        if (!store.cloudflareApprover(key)) {
            res.sendStatus(403);
            return;
        }
        const accepted = handoff.authorize(
            req.body?.state,
            req.body?.code,
            'android'
        );
        res.sendStatus(accepted ? 204 : 400);
    });
    mountOAuthClaimRoutes(router, handoff);
}
