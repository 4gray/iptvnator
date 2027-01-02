import express from 'express';
import { markHostedLan } from '../hosted-ingress';
import { createHostedWorkerTransport } from '../hosted-worker-transport';
import { withServer } from '../web-backend-app.spec-helpers';
import { createAccessGuard } from './access-guard';

function createApp() {
    const app = express();
    app.use(createAccessGuard('s3cret'));
    app.get('/health', (_req, res) => res.json({ ok: true }));
    app.get('/v1/instance', (_req, res) => res.json({ ok: true }));
    app.get('/v1/playlists', (_req, res) => res.json([]));
    return app;
}

describe('createAccessGuard', () => {
    it('lets an audio ticket play without the token, but not be issued', async () => {
        const app = createApp();
        app.get('/stream/audio/play/:ticket', (_req, res) =>
            res.sendStatus(204)
        );
        app.post('/stream/audio/tickets', (_req, res) => res.sendStatus(204));

        await withServer(app, async (origin) => {
            const play = await fetch(`${origin}/stream/audio/play/abc`);
            const issue = await fetch(`${origin}/stream/audio/tickets`, {
                method: 'POST',
            });
            const postToPlay = await fetch(`${origin}/stream/audio/play/abc`, {
                method: 'POST',
            });

            expect(play.status).toBe(204);
            expect(issue.status).toBe(401);
            expect(postToPlay.status).toBe(401);
        });
    });

    it('requires pairing for LAN library access and keeps desktop worker access private', async () => {
        const app = express();
        app.use(createAccessGuard('desktop-code', undefined, undefined, 'lan'));
        app.use((_req, res) => res.sendStatus(204));
        const send = createHostedWorkerTransport(app);
        await expect(
            send({ method: 'GET', path: '/v1/sources' })
        ).resolves.toMatchObject({ status: 204 });
        await expect(
            send({ method: 'POST', path: '/v1/favorites/operations', body: {} })
        ).resolves.toMatchObject({ status: 204 });

        const check = async (method: string, path: string, token?: string) => {
            const guard = createAccessGuard(
                'desktop-code',
                (candidate) => candidate === 'paired',
                undefined,
                'lan'
            );
            const req = {
                method,
                path,
                socket: {},
                get: (name: string) =>
                    name === 'authorization' && token
                        ? `Bearer ${token}`
                        : undefined,
            } as unknown as Parameters<typeof guard>[0];
            markHostedLan(req, 'http://192.168.40.5:4334');
            const next = jest.fn();
            const res = {
                status: jest.fn().mockReturnThis(),
                set: jest.fn().mockReturnThis(),
                json: jest.fn(),
                sendStatus: jest.fn(),
            };
            await guard(
                req,
                res as unknown as Parameters<typeof guard>[1],
                next
            );
            return next.mock.calls.length
                ? 204
                : (res.sendStatus.mock.calls[0]?.[0] ??
                      res.status.mock.calls[0]?.[0]);
        };
        expect(await check('GET', '/v1/sources/synthetic')).toBe(401);
        expect(await check('POST', '/v1/favorites/read')).toBe(401);
        expect(await check('POST', '/v1/favorites/operations')).toBe(401);
        expect(await check('GET', '/v1/sources', 'desktop-code')).toBe(401);
        expect(await check('GET', '/v1/sources')).toBe(401);
        expect(await check('GET', '/v1/sources', 'paired')).toBe(204);
    });
    it('lets public routes through', () =>
        withServer(createApp(), async (baseUrl) => {
            expect((await fetch(`${baseUrl}/health`)).status).toBe(200);
            expect((await fetch(`${baseUrl}/v1/instance`)).status).toBe(200);
        }));

    it('rejects a missing or wrong token with a JSON 401', () =>
        withServer(createApp(), async (baseUrl) => {
            const missing = await fetch(`${baseUrl}/v1/playlists`);
            const wrong = await fetch(`${baseUrl}/v1/playlists`, {
                headers: { authorization: 'Bearer nope' },
            });

            expect(missing.status).toBe(401);
            await expect(missing.json()).resolves.toMatchObject({
                code: 'unauthorized',
            });
            expect(wrong.status).toBe(401);
            // Lets the PWA tell it from a provider's 401 on a proxy route.
            expect(wrong.headers.get('www-authenticate')).toBe(
                'Bearer realm="iptvnator"'
            );
            expect(wrong.headers.get('access-control-expose-headers')).toBe(
                'WWW-Authenticate'
            );
        }));

    it('accepts the right token and lets preflight through', () =>
        withServer(createApp(), async (baseUrl) => {
            const ok = await fetch(`${baseUrl}/v1/playlists`, {
                headers: { authorization: 'Bearer s3cret' },
            });
            const preflight = await fetch(`${baseUrl}/v1/playlists`, {
                method: 'OPTIONS',
            });

            expect(ok.status).toBe(200);
            expect(preflight.status).not.toBe(401);
        }));

    it('reads the scheme case-insensitively and trims the token', () =>
        withServer(createApp(), async (baseUrl) => {
            const ok = await fetch(`${baseUrl}/v1/playlists`, {
                headers: { authorization: 'bearer    s3cret  ' },
            });

            expect(ok.status).toBe(200);
        }));

    it('rejects a long whitespace header quickly', () =>
        withServer(createApp(), async (baseUrl) => {
            const started = Date.now();
            const response = await fetch(`${baseUrl}/v1/playlists`, {
                headers: {
                    // Under Node's 16 KB header limit, so the guard sees it.
                    authorization: `bearer ${' '.repeat(10_000)}x`,
                },
            });

            expect(response.status).toBe(401);
            expect(Date.now() - started).toBeLessThan(1_000);
        }));
});
