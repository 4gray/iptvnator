import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Server } from 'node:http';
import { requestTestServer, serverOrigin } from './http-server.spec-helpers';
import { closeGracefully } from './graceful-shutdown';
import { listenHosted } from './hosted-listener';
import { createHostedWebApp } from './hosted-web-app';
import { createHostedWorkerTransport } from './hosted-worker-transport';
import { createWebBackendApp } from './web-backend-app';
import { withTempStorage } from './storage/server-storage.spec-helpers';

const stable = 'file://com.iptvnator.tv.prototype-webos';
const nightly = 'file://com.iptvnator.tv.nightly-webos';
const nightlyServerClient =
    'file://com.iptvnator.tv.nightly.serverclient-webos';
const publicOrigin = 'https://library.example.test';

type TestRequest = {
    method?: string;
    headers?: Record<string, string>;
    body?: string;
};

// The native HTTP request preserves deliberately forged Host headers; fetch
// normalizes them to the actual connection target.
function send(
    server: Server,
    path: string,
    init: TestRequest
): Promise<Response> {
    return new Promise((resolve, reject) => {
        const outgoing = requestTestServer(
            server,
            serverOrigin(server),
            {
                path,
                method: init.method ?? 'GET',
                headers: {
                    ...init.headers,
                    ...(init.body
                        ? { 'Content-Length': Buffer.byteLength(init.body) }
                        : {}),
                },
            },
            (response) => {
                const chunks: Buffer[] = [];
                response.on('data', (chunk) => chunks.push(chunk));
                response.on('error', reject);
                response.on('end', () => {
                    const headers = new Headers();
                    for (let i = 0; i < response.rawHeaders.length; i += 2)
                        headers.append(
                            response.rawHeaders[i],
                            response.rawHeaders[i + 1]
                        );
                    const body = Buffer.concat(chunks);
                    resolve(
                        new Response(
                            body.length ? new Uint8Array(body) : null,
                            { status: response.statusCode ?? 500, headers }
                        )
                    );
                });
            }
        );
        outgoing.on('error', reject);
        outgoing.end(init.body);
    });
}

describe.each(['lan', 'proxy'] as const)(
    'hosted TV pairing on %s listener',
    (hostedMode) => {
        it('permits only exact packaged TV API origins with real approval and revocable authentication', () =>
            withTempStorage(async (storage) => {
                const assets = await mkdtemp(
                    join(tmpdir(), 'iptvnator-hosted-tv-')
                );
                await writeFile(
                    join(assets, 'index.html'),
                    '<title>Test</title>'
                );
                const api = createWebBackendApp({
                    storage,
                    accessToken: 'synthetic-admin-token',
                    devicePairingEnabled: true,
                    hostedMode,
                    hostedIngress: {
                        origin: hostedMode === 'proxy' ? publicOrigin : '',
                    },
                    clientOrigins: ['*'],
                });
                const owner = createHostedWorkerTransport(api);
                const server = await listenHosted(
                    createHostedWebApp(api, assets),
                    '127.0.0.1',
                    0,
                    hostedMode === 'proxy' ? new URL(publicOrigin) : undefined
                );
                const base = serverOrigin(server);
                const host = new URL(
                    hostedMode === 'proxy' ? publicOrigin : base
                ).host;
                const call = (
                    path: string,
                    origin: string,
                    init: TestRequest = {}
                ) =>
                    send(server, path, {
                        ...init,
                        headers: {
                            Host: host,
                            Origin: origin,
                            ...init.headers,
                        },
                    });
                const post = (
                    path: string,
                    origin: string,
                    body: object,
                    headers: Record<string, string> = {}
                ) =>
                    call('/api/v1/device-pairing/' + path, origin, {
                        method: 'POST',
                        headers: {
                            'Content-Type': 'application/json',
                            ...headers,
                        },
                        body: JSON.stringify(body),
                    });
                try {
                    for (const origin of [
                        stable,
                        nightly,
                        nightlyServerClient,
                    ]) {
                        const preflight = await call(
                            '/api/v1/device-pairing/start',
                            origin,
                            {
                                method: 'OPTIONS',
                                headers: {
                                    'Access-Control-Request-Method': 'POST',
                                    'Access-Control-Request-Headers':
                                        'content-type',
                                },
                            }
                        );
                        expect(preflight.status).toBe(200);
                        expect(
                            preflight.headers.get('access-control-allow-origin')
                        ).toBe(origin);
                        const started = await post('start', origin, {
                            name: 'Test TV',
                        });
                        expect(started.status).toBe(201);
                        const { claimId, claimSecret, approvalUrl } =
                            await started.json();
                        if (hostedMode === 'proxy')
                            expect(approvalUrl).toBe(
                                publicOrigin + '/approve-device/' + claimId
                            );
                        const credentials = { claimId, claimSecret };
                        expect(
                            await (
                                await post('complete', origin, credentials)
                            ).json()
                        ).toEqual({ status: 'pending' });
                        expect(
                            (
                                await post(
                                    'approve',
                                    origin,
                                    { claimId },
                                    {
                                        Authorization:
                                            'Bearer synthetic-admin-token',
                                    }
                                )
                            ).status
                        ).toBe(403);
                        expect(
                            (await post('browser-approve', origin, { claimId }))
                                .status
                        ).toBe(403);
                        expect(
                            await owner({
                                method: 'POST',
                                path: '/v1/device-pairing/approve',
                                body: { claimId },
                            })
                        ).toMatchObject({ status: 204 });
                        const completed = await post(
                            'complete',
                            origin,
                            credentials
                        );
                        expect(completed.status).toBe(200);
                        const approved = await completed.json();
                        expect(approved.instanceId).toBe(
                            storage.database.instanceId
                        );
                        expect(
                            (await post('complete', origin, credentials)).status
                        ).toBe(404);
                        const bearer = {
                            Authorization: 'Bearer ' + approved.token,
                        };
                        expect(
                            (await call('/api/v1/playlists', origin)).status
                        ).toBe(401);
                        expect(
                            (
                                await call('/api/v1/playlists', origin, {
                                    headers: bearer,
                                })
                            ).status
                        ).toBe(200);
                        expect(
                            (
                                await call('/api/v1/devices', origin, {
                                    headers: bearer,
                                })
                            ).status
                        ).toBe(403);
                        const devices = await owner({
                            method: 'GET',
                            path: '/v1/devices',
                        });
                        const { id } = (
                            devices.body as { devices: Array<{ id: string }> }
                        ).devices[0];
                        expect(
                            await owner({
                                method: 'DELETE',
                                path: '/v1/devices/' + id,
                            })
                        ).toMatchObject({ status: 204 });
                        expect(
                            (
                                await call('/api/v1/playlists', origin, {
                                    headers: bearer,
                                })
                            ).status
                        ).toBe(401);
                        expect(
                            (await call('/approve-device/' + claimId, origin))
                                .status
                        ).toBe(403);
                    }
                    for (const origin of [
                        'null',
                        'https://attacker.test',
                        nightly + '.attacker',
                        nightlyServerClient + '.attacker',
                        'file://random-app',
                    ])
                        expect(
                            (await post('start', origin, { name: 'Untrusted' }))
                                .status
                        ).toBe(403);
                    expect(
                        (
                            await post(
                                'start',
                                nightly,
                                { name: 'Forged host' },
                                {
                                    Host: 'attacker.test',
                                    'X-Forwarded-Host': host,
                                    'X-Forwarded-Proto': 'https',
                                }
                            )
                        ).status
                    ).toBe(403);
                } finally {
                    await closeGracefully(server, 0);
                    await rm(assets, { recursive: true, force: true });
                }
            }));
    }
);
