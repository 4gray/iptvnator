import express from 'express';
import Database from 'better-sqlite3';
import { markHostedIngress } from '../hosted-ingress';
import { createHostedWorkerTransport } from '../hosted-worker-transport';
import { DevicePairingStore } from './device-pairing-store';
import { createTvOAuthHandoff } from './tv-oauth-enrollment';
import { mountTvOAuthHandoff } from './tv-oauth-handoff';

const origin = 'https://library.example.test';
const challenge = 'a'.repeat(43);
const key = 'b'.repeat(43);

describe('TV OAuth handoff', () => {
    it('requires both approval and a matching one-time proof, expires, and releases capacity', () => {
        let now = 0;
        const handoff = createTvOAuthHandoff(() => now);
        const entry = handoff.start()!;
        expect(handoff.request(entry.state)).toBeUndefined();
        handoff.setAuthorization(entry.state, 'https://example.test/authorize');
        expect(handoff.request(entry.state)).toEqual({
            authorize: 'https://example.test/authorize',
            expiresAt: entry.expiresAt,
        });
        expect(handoff.claim(entry.state, challenge)).toBeUndefined();
        expect(handoff.claim(entry.state, 'short')).toBeUndefined();
        expect(handoff.claim(entry.state, 42)).toBeUndefined();
        expect(handoff.claim(entry.state, entry.proof)).toEqual({
            status: 'pending',
        });
        expect(handoff.approve(entry.state, () => undefined)).toBe(429);
        expect(handoff.authorize(entry.state, '')).toBe(false);
        expect(handoff.authorize(entry.state, 'x'.repeat(8193))).toBe(false);
        expect(handoff.authorize(entry.state, null)).toBe(false);
        expect(handoff.authorize(entry.state, 'code', 'android')).toBe(false);
        expect(handoff.authorize(entry.state, 'code')).toBe(true);
        expect(handoff.authorize(entry.state, 'replay')).toBe(false);
        expect(handoff.claim(entry.state, entry.proof)).toEqual({
            status: 'pending',
        });
        expect(handoff.approve(entry.state, () => 'invite')).toBe(204);
        const issueAgain = jest.fn();
        expect(handoff.approve(entry.state, issueAgain)).toBe(204);
        expect(issueAgain).not.toHaveBeenCalled();
        expect(handoff.claim(entry.state, entry.proof)).toEqual({
            status: 'authorized',
            code: 'code',
            inviteId: 'invite',
        });
        expect(handoff.claim(entry.state, entry.proof)).toBeUndefined();
        expect(handoff.approve(entry.state, issueAgain)).toBe(404);
        expect(handoff.approve('invalid', issueAgain)).toBe(404);
        const android = handoff.start('android')!;
        expect(handoff.authorize(android.state, 'code', 'android')).toBe(false);
        expect(handoff.approve(android.state, () => 'invite')).toBe(204);
        expect(handoff.authorize(android.state, 'code', 'android')).toBe(true);
        handoff.cancel(android.state);
        expect(handoff.claim(android.state, android.proof)).toBeUndefined();
        for (let i = 0; i < 64; ++i) expect(handoff.start()).toBeDefined();
        expect(handoff.start()).toBeUndefined();
        now += 300000;
        expect(handoff.start()).toBeDefined();
    });

    let db: Database.Database;
    beforeEach(() => {
        db = new Database(':memory:');
    });
    afterEach(() => {
        jest.restoreAllMocks();
        db.close();
    });

    function setup() {
        const store = new DevicePairingStore(db);
        const invite = store.invite(origin, true)!;
        store.registerCloudflareDevice(invite.inviteId, origin, 'Phone', key);
        const phone = store.list(true).devices[0];
        store.setApproval(phone.id, true, true);
        const app = express();
        app.use(express.json());
        app.use((req, _res, next) => {
            if (req.get('x-test-ingress')) markHostedIngress(req, origin);
            next();
        });
        const router = express.Router();
        mountTvOAuthHandoff(
            router,
            store,
            'instance',
            async (req) => req.headers.authorization === 'Bearer test'
        );
        app.use(router);
        const send = createHostedWorkerTransport(app);
        const headers = {
            'x-test-ingress': 'yes',
            'x-iptvnator-device-key': key,
            'x-iptvnator-instance-id': 'instance',
            authorization: 'Bearer test',
        };
        const post = (route: string, body: unknown, h = headers) =>
            send({
                method: 'POST',
                path: '/device-pairing/tv-oauth/' + route,
                headers: h,
                body: body as Record<string, unknown>,
            });
        return { post, headers, send, store, phone };
    }

    it('validates ingress, Access, device, instance, callback mode, and one-time Android approval', async () => {
        const { post, headers } = setup();
        const fetcher = jest
            .spyOn(global, 'fetch')
            .mockResolvedValueOnce(
                Response.json({
                    issuer: origin,
                    registration_endpoint: origin + '/register',
                    authorization_endpoint: origin + '/authorize',
                })
            )
            .mockResolvedValueOnce(Response.json({ client_id: 'client' }));
        expect(
            (await post('start', {}, { ...headers, 'x-test-ingress': '' }))
                .status
        ).toBe(403);
        expect((await post('start', { callbackMode: 'other' })).status).toBe(
            400
        );
        expect((await post('start', { callbackMode: 'android' })).status).toBe(
            400
        );
        expect((await post('start', { codeChallenge: 'short' })).status).toBe(
            400
        );
        const start = await post('start', {
            callbackMode: 'android',
            codeChallenge: challenge,
        });
        expect(start.status).toBe(201);
        const enrollment = start.body as {
            state: string;
            proof: string;
            redirectUri: string;
        };
        expect(enrollment.redirectUri).toBe(
            'org.tvshell.iptvnator://oauth/callback'
        );
        for (const route of ['request', 'approve', 'complete']) {
            expect(
                (
                    await post(route, enrollment, {
                        ...headers,
                        authorization: '',
                    })
                ).status
            ).toBe(403);
            expect(
                (
                    await post(route, enrollment, {
                        ...headers,
                        'x-iptvnator-device-key': 'short',
                    })
                ).status
            ).toBe(403);
            expect(
                (
                    await post(route, enrollment, {
                        ...headers,
                        'x-iptvnator-device-key': challenge,
                    })
                ).status
            ).toBe(403);
            expect(
                (
                    await post(route, enrollment, {
                        ...headers,
                        'x-iptvnator-instance-id': 'wrong',
                    })
                ).status
            ).toBe(409);
        }
        const request = await post('request', enrollment);
        expect(request.status).toBe(200);
        const authorize = new URL(
            (request.body as { authorize: string }).authorize
        );
        expect(authorize.searchParams.get('code_challenge')).toBe(challenge);
        expect(authorize.searchParams.get('state')).toBe(enrollment.state);
        expect((await post('request', { state: 'bogus' })).status).toBe(404);
        expect(
            (await post('complete', { ...enrollment, code: 'code' })).status
        ).toBe(400);
        expect((await post('approve', enrollment)).status).toBe(204);
        expect(
            (await post('complete', { ...enrollment, code: 'code' })).status
        ).toBe(204);
        expect(
            (await post('claim', { ...enrollment, proof: challenge })).status
        ).toBe(404);
        expect(await post('claim', enrollment)).toMatchObject({
            status: 200,
            body: { status: 'authorized', code: 'code' },
        });
        expect((await post('claim', enrollment)).status).toBe(404);
        expect(
            (
                await post('start', {
                    callbackMode: 'android',
                    codeChallenge: challenge,
                })
            ).status
        ).toBe(201);
        expect(fetcher).toHaveBeenCalledTimes(2);
    });

    it.each(['permission', 'phone', 'all'])(
        'invalidates an unclaimed authorization when the host revokes %s',
        async (target) => {
            const { post, store, phone } = setup();
            const { state, proof } = store.tvOAuth.start('android')!;
            const other = store.tvOAuth.start()!;
            expect((await post('approve', { state })).status).toBe(204);
            expect(
                (await post('complete', { state, code: 'fixture' })).status
            ).toBe(204);
            if (target === 'permission')
                store.setApproval(phone.id, false, true);
            else if (target === 'phone') store.revoke(phone.id, true);
            else store.revokeAll();

            expect((await post('claim', { state, proof })).status).toBe(404);
            expect((await post('claim', other)).status).toBe(
                target === 'all' ? 404 : 200
            );
        }
    );

    it.each([
        [{ issuer: origin, registration_endpoint: origin + '/register' }],
        [
            {
                issuer: 'https://evil.example.test',
                registration_endpoint: origin + '/register',
            },
        ],
        [
            {
                issuer: origin,
                registration_endpoint: 'http://library.example.test/register',
            },
        ],
        [
            {
                issuer: origin,
                registration_endpoint: origin + '/register#fragment',
            },
        ],
        [
            {
                issuer: origin,
                registration_endpoint: origin + '/register',
                authorization_endpoint: 'https://evil.example.test/authorize',
            },
        ],
        [{ issuer: origin }],
    ])(
        'rejects invalid discovery without external registration and allows retry',
        async (metadata) => {
            const { post } = setup();
            const fetcher = jest
                .spyOn(global, 'fetch')
                .mockRejectedValue(new Error('Unexpected request'))
                .mockResolvedValueOnce(Response.json(metadata));
            expect(
                (await post('start', { codeChallenge: challenge })).status
            ).toBe(502);
            expect(fetcher).toHaveBeenCalledTimes(1);
            fetcher
                .mockResolvedValueOnce(
                    Response.json({
                        issuer: origin,
                        registration_endpoint: origin + '/register',
                        authorization_endpoint: origin + '/authorize',
                    })
                )
                .mockResolvedValueOnce(Response.json({ client_id: 'id' }));
            expect(
                (await post('start', { codeChallenge: challenge })).status
            ).toBe(201);
        }
    );
});
