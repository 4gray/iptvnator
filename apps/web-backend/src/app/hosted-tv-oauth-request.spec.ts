import express from 'express';
import nodeAssert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { listenHosted } from './hosted-listener';
import { createHostedCloudflareAccess } from './hosted-tv-oauth-request';
import { createHostedWebApp } from './hosted-web-app';
import { requestTestServer, serverOrigin } from './http-server.spec-helpers';
import { DevicePairingStore } from './storage/device-pairing-store';
import { withTempStorage } from './storage/server-storage.spec-helpers';
import { createWebBackendApp } from './web-backend-app';

const assert: Omit<typeof nodeAssert, 'deepEqual'> & {
    deepEqual(actual: unknown, expected: unknown): void;
} = {
    ...nodeAssert,
    deepEqual(actual: unknown, expected: unknown) {
        nodeAssert.deepEqual(JSON.parse(JSON.stringify(actual)), expected);
    },
};

it('enrolls a webOS device through the hosted listener and keeps library access protected', () =>
    withTempStorage(async (storage) => {
        const origin = 'https://library.example.test';
        const issuer = 'https://fixture.cloudflareaccess.com';
        const pairing = '/api/v1/device-pairing';
        const enrollment = pairing + '/tv-oauth';
        const instance = storage.database.instanceId;
        const store = new DevicePairingStore(storage.database.sqlite);
        const phoneKey = 'p'.repeat(43);
        const tvKey = 't'.repeat(43);
        const invitation = store.invite(origin, true)!;
        assert.equal(
            store.registerCloudflareDevice(
                invitation.inviteId,
                origin,
                'Phone',
                phoneKey
            ),
            'active'
        );
        const phone = store.list(true).devices[0];
        assert.ok(store.setApproval(phone.id, true, true));
        const check = async (request: {
            headers: { authorization?: string };
        }) =>
            ['Bearer phone-fixture', 'Bearer tv-fixture'].includes(
                request.headers.authorization ?? ''
            );
        const nativeFetch = globalThis.fetch;
        let registered = false;
        globalThis.fetch = async (input, init) => {
            if (new URL(String(input)).hostname === '127.0.0.1')
                return nativeFetch(input, init);
            if (
                String(input) ===
                origin + '/.well-known/oauth-authorization-server'
            )
                return Response.json({
                    issuer,
                    registration_endpoint: issuer + '/register',
                    authorization_endpoint: issuer + '/authorize',
                });
            assert.equal(String(input), issuer + '/register');
            assert.equal(new Headers(init?.headers).get('origin'), null);
            const redirects = JSON.parse(String(init?.body)).redirect_uris;
            assert.equal(redirects.length, 1);
            assert.ok(
                [
                    origin + enrollment + '/callback',
                    'org.tvshell.iptvnator://oauth/callback',
                ].includes(redirects[0])
            );
            registered = true;
            return Response.json(
                { client_id: 'fixture-client' },
                { status: 201 }
            );
        };
        const assets = mkdtempSync(join(tmpdir(), 'iptvnator-tv-pairing-'));
        writeFileSync(
            join(assets, 'index.html'),
            '<!doctype html><title>Fixture</title>'
        );
        try {
            const api = createWebBackendApp({
                storage,
                accessToken: 'fixture-admin',
                hostedMode: 'cloudflare',
                hostedIngress: { origin },
                cloudflareAccess: check,
                devicePairingEnabled: true,
                clientOrigins: ['*'],
            });
            const app = createHostedWebApp(
                api,
                assets,
                createHostedCloudflareAccess(origin, check)
            );
            // Model a hostname-wide Access policy in front of the origin.
            // A bare tunnel request still has to pass the origin's own guard.
            const edge = express();
            const publicPaths = new Set<string>();
            let protectedHost = false;
            edge.use(async (req, res, next) => {
                if (
                    !protectedHost ||
                    req.method === 'OPTIONS' ||
                    publicPaths.has(req.path) ||
                    (await check(req))
                ) {
                    next();
                    return;
                }
                res.set('WWW-Authenticate', 'Bearer').sendStatus(403);
            });
            edge.use(app);
            const server = await listenHosted(
                edge,
                '127.0.0.1',
                0,
                new URL(origin),
                undefined,
                true
            );
            try {
                // Fetch may silently replace Host on newer Node/undici;
                // use the actual Node HTTP parser/listener and explicit Host.
                const call = async (url: string, init: RequestInit = {}) =>
                    new Promise<Response>((resolve, reject) => {
                        const outgoing = requestTestServer(
                            server,
                            url,
                            {
                                method: init.method,
                                headers: Object.fromEntries(
                                    new Headers(init.headers)
                                ),
                            },
                            (response) => {
                                const chunks: Buffer[] = [];
                                response.on('data', (chunk: Buffer) =>
                                    chunks.push(chunk)
                                );
                                response.once('error', reject);
                                response.once('end', () => {
                                    const headers = new Headers();
                                    for (
                                        let i = 0;
                                        i < response.rawHeaders.length;
                                        i += 2
                                    )
                                        headers.append(
                                            response.rawHeaders[i],
                                            response.rawHeaders[i + 1]
                                        );
                                    const body = Buffer.concat(chunks);
                                    resolve(
                                        new Response(
                                            body.length
                                                ? new Uint8Array(body)
                                                : null,
                                            {
                                                status: response.statusCode,
                                                headers,
                                            }
                                        )
                                    );
                                });
                            }
                        );
                        outgoing.once('error', reject);
                        outgoing.end(init.body as string | undefined);
                    });
                const base = serverOrigin(server);
                const address = { host: new URL(origin).host };
                const tv = { origin: 'null' };
                const tvAuth = {
                    ...tv,
                    authorization: 'Bearer tv-fixture',
                    'X-IPTVnator-Instance-Id': instance,
                    'X-IPTVnator-Device-Key': tvKey,
                };
                const phoneAuth = {
                    authorization: 'Bearer phone-fixture',
                    'X-IPTVnator-Instance-Id': instance,
                    'X-IPTVnator-Device-Key': phoneKey,
                };
                const post = (
                    path: string,
                    body: unknown,
                    headers: Record<string, string> = {}
                ) =>
                    call(base + path, {
                        method: 'POST',
                        headers: {
                            ...address,
                            'content-type': 'application/json',
                            ...headers,
                        },
                        body: JSON.stringify(body),
                    });
                const read = (
                    path: string,
                    headers: Record<string, string> = {}
                ) => call(base + path, { headers: { ...address, ...headers } });
                // The approval page and HTTPS callback require an Access
                // session even when the caller reaches the tunnel directly.
                assert.equal((await read('/approve-tv')).status, 403);
                assert.equal(
                    (await read(enrollment + '/callback')).status,
                    403
                );
                protectedHost = true;
                const startPath = enrollment + '/start';
                const claimPath = enrollment + '/claim';
                const blocked = await post(startPath, {}, tv);
                assert.equal(blocked.status, 403);
                assert.equal(blocked.headers.get('www-authenticate'), 'Bearer');
                publicPaths.add(startPath);
                assert.equal((await post(claimPath, {}, tv)).status, 403);
                publicPaths.add(claimPath);
                assert.equal((await read('/approve-tv')).status, 403);
                const browser = { authorization: 'Bearer phone-fixture' };
                assert.equal((await read('/approve-tv', browser)).status, 200);
                const preflight = await call(base + enrollment + '/start', {
                    method: 'OPTIONS',
                    headers: {
                        ...address,
                        ...tv,
                        'access-control-request-method': 'POST',
                    },
                });
                assert.equal(preflight.status, 200);
                assert.equal(
                    preflight.headers.get('access-control-allow-origin'),
                    'null'
                );
                const nightly =
                    'file://com.iptvnator.tv.nightly.serverclient-webos';
                for (const appOrigin of [nightly, nightly + '.invalid']) {
                    const reply = await call(base + startPath, {
                        method: 'OPTIONS',
                        headers: {
                            ...address,
                            origin: appOrigin,
                            'access-control-request-method': 'POST',
                        },
                    });
                    assert.equal(
                        reply.headers.get('access-control-allow-origin'),
                        appOrigin === nightly ? nightly : null
                    );
                }
                assert.equal(
                    (
                        await post(
                            enrollment + '/start',
                            {},
                            { origin: 'https://other.example.test' }
                        )
                    ).status,
                    403
                );

                assert.equal(
                    (
                        await post(
                            enrollment + '/start',
                            { codeChallenge: 'bad' },
                            tv
                        )
                    ).status,
                    400
                );
                const legacy = await post(enrollment + '/start', {}, tv);
                assert.equal(legacy.status, 201);
                const { state: legacyState, proof: legacyProof } =
                    await legacy.json();
                assert.equal(
                    (
                        await post(
                            enrollment + '/request',
                            { state: legacyState },
                            phoneAuth
                        )
                    ).status,
                    404
                );
                const nativeStart = await post(
                    enrollment + '/start',
                    { codeChallenge: 'a'.repeat(43), callbackMode: 'android' },
                    tv
                );
                assert.equal(nativeStart.status, 201);
                const native = await nativeStart.json();
                assert.equal(
                    native.redirectUri,
                    'org.tvshell.iptvnator://oauth/callback'
                );
                const poll = (state: string, proof: string) =>
                    post(enrollment + '/claim', { state, proof }, tv);
                const peer = nativeStart.headers.get('ratelimit-policy');
                const first = await poll(legacyState, legacyProof);
                const second = await poll(native.state, native.proof);
                assert.ok(peer);
                assert.deepEqual(await first.json(), { status: 'pending' });
                assert.deepEqual(await second.json(), { status: 'pending' });
                const firstPolicy = first.headers.get('ratelimit-policy');
                const secondPolicy = second.headers.get('ratelimit-policy');
                assert.notEqual(firstPolicy, peer);
                assert.notEqual(secondPolicy, peer);
                assert.notEqual(firstPolicy, secondPolicy);
                const mismatch = await poll(native.state, legacyProof);
                assert.equal(mismatch.status, 404);
                assert.equal(mismatch.headers.get('ratelimit-policy'), peer);
                const nativeDetails = await (
                    await post(
                        enrollment + '/request',
                        { state: native.state },
                        phoneAuth
                    )
                ).json();
                assert.equal(
                    new URL(nativeDetails.authorize).searchParams.get(
                        'redirect_uri'
                    ),
                    native.redirectUri
                );
                assert.equal(
                    (
                        await post(
                            enrollment + '/complete',
                            {
                                state: native.state,
                                code: 'fixture-native-code',
                            },
                            tv
                        )
                    ).status,
                    403
                );
                assert.equal(
                    (
                        await post(
                            enrollment + '/complete',
                            {
                                state: native.state,
                                code: 'fixture-native-code',
                            },
                            phoneAuth
                        )
                    ).status,
                    400
                );
                assert.equal(
                    (
                        await read(
                            enrollment +
                                '/callback?' +
                                new URLSearchParams({
                                    state: native.state,
                                    code: 'fixture-wrong-mode',
                                }),
                            browser
                        )
                    ).status,
                    400
                );
                assert.equal(
                    (
                        await post(
                            enrollment + '/approve',
                            { state: native.state },
                            phoneAuth
                        )
                    ).status,
                    204
                );
                const nativeCode = 'q'.repeat(8192);
                assert.equal(
                    (
                        await post(
                            enrollment + '/complete',
                            { state: native.state, code: nativeCode + 'x' },
                            phoneAuth
                        )
                    ).status,
                    400
                );
                assert.equal(
                    (
                        await post(
                            enrollment + '/complete',
                            {
                                state: native.state,
                                code: nativeCode,
                            },
                            phoneAuth
                        )
                    ).status,
                    204
                );
                const nativeClaim = await (
                    await post(
                        enrollment + '/claim',
                        { state: native.state, proof: native.proof },
                        tv
                    )
                ).json();
                assert.equal(nativeClaim.status, 'authorized');
                assert.equal(nativeClaim.code, nativeCode);
                const replay = await poll(native.state, native.proof);
                assert.equal(replay.status, 404);
                assert.equal(replay.headers.get('ratelimit-policy'), peer);
                assert.equal(
                    (
                        await post(
                            enrollment + '/complete',
                            {
                                state: native.state,
                                code: 'fixture-native-code',
                            },
                            phoneAuth
                        )
                    ).status,
                    400
                );
                const challenge = 'c'.repeat(43);
                const start = await post(
                    enrollment + '/start',
                    { codeChallenge: challenge },
                    tv
                );
                assert.equal(start.status, 201);
                const { state, proof, clientId } = await start.json();
                assert.equal(clientId, 'fixture-client');
                assert.ok(registered);
                assert.equal(
                    (await post(enrollment + '/request', { state }, tv)).status,
                    403
                );
                const requested = await post(
                    enrollment + '/request',
                    { state },
                    phoneAuth
                );
                assert.equal(requested.status, 200);
                const details = await requested.json();
                const authorization = new URL(details.authorize);
                assert.equal(authorization.origin, issuer);
                assert.equal(authorization.searchParams.get('state'), state);
                assert.equal(
                    authorization.searchParams.get('code_challenge'),
                    challenge
                );
                assert.equal(
                    authorization.searchParams.get('code_challenge_method'),
                    'S256'
                );
                assert.equal(
                    authorization.searchParams.get('redirect_uri'),
                    origin + enrollment + '/callback'
                );
                assert.equal(
                    authorization.searchParams.get('resource'),
                    origin
                );
                assert.equal(details.proof, undefined);
                assert.equal(
                    (
                        await post(
                            enrollment + '/request',
                            { state: 'z'.repeat(43) },
                            phoneAuth
                        )
                    ).status,
                    404
                );
                assert.equal(
                    (
                        await post(
                            enrollment + '/request',
                            { state },
                            {
                                ...phoneAuth,
                                'X-IPTVnator-Instance-Id': 'other-instance',
                            }
                        )
                    ).status,
                    409
                );

                assert.equal(
                    (await post(enrollment + '/approve', { state })).status,
                    403
                );
                assert.equal((await read('/api/v1/playlists', tv)).status, 403);
                assert.equal(
                    (await read('/api/v1/playlists', tvAuth)).status,
                    403
                );
                const callback = enrollment + '/callback?state=' + state;
                const denied = callback + '&error=access_denied';
                assert.equal(
                    (await read(callback + '&code=unused')).status,
                    403
                );
                assert.equal((await read(denied, browser)).status, 400);
                assert.equal(
                    (await read(denied + '&code=ignored', browser)).status,
                    400
                );
                assert.equal(
                    (await read(callback + '&code=fixture-code', browser))
                        .status,
                    200
                );
                assert.deepEqual(
                    await (
                        await post(enrollment + '/claim', { state, proof }, tv)
                    ).json(),
                    { status: 'pending' }
                );
                assert.equal(
                    (await post(enrollment + '/approve', { state }, phoneAuth))
                        .status,
                    204
                );
                assert.equal(
                    (
                        await post(
                            enrollment + '/claim',
                            { state, proof: phoneKey },
                            tv
                        )
                    ).status,
                    404
                );

                const claim = await (
                    await post(enrollment + '/claim', { state, proof }, tv)
                ).json();
                assert.equal(claim.status, 'authorized');
                assert.equal(claim.code, 'fixture-code');
                assert.equal(
                    (await post(enrollment + '/claim', { state, proof }, tv))
                        .status,
                    404
                );
                assert.equal(
                    (
                        await post(
                            pairing + '/cloudflare',
                            { inviteId: claim.inviteId, name: 'TV' },
                            tvAuth
                        )
                    ).status,
                    204
                );
                const sources = await read(
                    '/api/v1/playlists?view=meta',
                    tvAuth
                );
                assert.equal(sources.status, 200);
                assert.deepEqual(await sources.json(), []);
                assert.equal((await read('/', tvAuth)).status, 403);
                assert.ok(
                    store.revoke(
                        store
                            .list(true)
                            .devices.find((device) => device.name === 'TV')!.id,
                        true
                    )
                );
                assert.equal(
                    (await read('/api/v1/playlists', tvAuth)).status,
                    403
                );
            } finally {
                await new Promise<void>((resolve, reject) =>
                    server.close((error) => (error ? reject(error) : resolve()))
                );
            }
        } finally {
            globalThis.fetch = nativeFetch;
            rmSync(assets, { recursive: true, force: true });
        }
    }));
