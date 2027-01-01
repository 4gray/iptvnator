import { TestBed } from '@angular/core/testing';
import { DataService } from '@iptvnator/services';
import {
    CONNECTIVITY_GUARD_RESET,
    STALKER_REQUEST,
} from '@iptvnator/shared/interfaces';
import { StalkerPortalDiscoveryService } from './stalker-portal-discovery.service';
import { StalkerSessionService } from './stalker-session.service';

jest.mock('@iptvnator/portal/shared/util', () => ({
    createLogger: () => ({
        debug: jest.fn(),
        info: jest.fn(),
        warn: jest.fn(),
        error: jest.fn(),
    }),
}));

const MAC = '00:1A:79:AA:BB:CC';

describe('StalkerPortalDiscoveryService', () => {
    let service: StalkerPortalDiscoveryService;
    let sendIpcEvent: jest.Mock;
    let authenticate: jest.Mock;

    /** Maps probed endpoint URL → resolved value or rejection. */
    function mockProbes(
        handlers: Record<string, { resolve?: unknown; reject?: unknown }>
    ): void {
        sendIpcEvent.mockImplementation((event, payload) => {
            // Discovery clears the main process' connectivity guard first; the
            // real handler answers with the outcome of that reset.
            if (event === CONNECTIVITY_GUARD_RESET) {
                return Promise.resolve({ success: true });
            }

            const { url } = payload as { url: string };
            const handler = handlers[url];
            if (!handler) {
                return Promise.reject(new Error(`unexpected probe for ${url}`));
            }
            if ('reject' in handler) {
                return Promise.reject(handler.reject);
            }
            return Promise.resolve(handler.resolve);
        });
    }

    /** The portal requests only, excluding the guard reset discovery sends. */
    function probeCalls(): unknown[][] {
        return sendIpcEvent.mock.calls.filter(
            ([event]) => event === STALKER_REQUEST
        );
    }

    beforeEach(() => {
        sendIpcEvent = jest.fn();
        authenticate = jest.fn();

        TestBed.configureTestingModule({
            providers: [
                { provide: DataService, useValue: { sendIpcEvent } },
                { provide: StalkerSessionService, useValue: { authenticate } },
            ],
        });

        service = TestBed.inject(StalkerPortalDiscoveryService);
    });

    it('does not authenticate or probe another endpoint after cancellation', async () => {
        let finish!: (value: unknown) => void;
        sendIpcEvent.mockImplementation((event) =>
            event === CONNECTIVITY_GUARD_RESET
                ? Promise.resolve()
                : new Promise((resolve) => {
                      finish = resolve;
                  })
        );
        const controller = new AbortController();
        const pending = service.discover(
            'https://fixture.example/c',
            MAC,
            {},
            { signal: controller.signal }
        );
        await Promise.resolve();
        await Promise.resolve();
        controller.abort();
        finish('Authorization failed.');
        await pending;
        expect(probeCalls()).toHaveLength(1);
        expect(authenticate).not.toHaveBeenCalled();
    });

    it('waits for endpoint candidate coordination before probing it', async () => {
        let releaseCandidate: () => void = () => undefined;
        const candidateGate = new Promise<void>((resolve) => {
            releaseCandidate = resolve;
        });
        const onEndpointCandidate = jest.fn(() => candidateGate);
        mockProbes({
            'http://panel.example/portal.php': {
                resolve: { js: [{ id: '1', title: 'News' }] },
            },
        });

        const pending = service.discover(
            'http://panel.example/c',
            MAC,
            {},
            {
                onEndpointCandidate,
            }
        );
        await new Promise((resolve) => setTimeout(resolve));
        expect(onEndpointCandidate).toHaveBeenCalledWith(
            'http://panel.example/portal.php'
        );
        expect(probeCalls()).toHaveLength(0);

        releaseCandidate();
        await pending;
        expect(probeCalls()).toHaveLength(1);
    });

    it('resolves a tolerant portal.php panel as a simple portal without authenticating', async () => {
        mockProbes({
            'http://panel.example/portal.php': {
                resolve: { js: [{ id: '1', title: 'News' }] },
            },
        });

        const outcome = await service.discover('http://panel.example/c', MAC);

        expect(outcome).toEqual({
            status: 'resolved',
            portalUrl: 'http://panel.example/portal.php',
            isFullStalkerPortal: false,
        });
        expect(authenticate).not.toHaveBeenCalled();
        // The winning candidate ends discovery — no further probes.
        expect(probeCalls()).toHaveLength(1);
    });

    describe('host connectivity guard', () => {
        it('clears the guard before probing, so an edited address is never refused', async () => {
            // Import, an edited connection and lazy repair all come through
            // here, and each is a deliberate "talk to this portal".
            mockProbes({
                'http://panel.example/portal.php': {
                    resolve: { js: [{ id: '1', title: 'News' }] },
                },
            });

            await service.discover('http://panel.example/c', MAC);

            expect(sendIpcEvent.mock.calls[0]).toEqual([
                CONNECTIVITY_GUARD_RESET,
                { url: 'http://panel.example/c' },
            ]);
        });

        it('exempts every probe from the guard', async () => {
            // Candidates that do not exist fail BY DESIGN; counting those would
            // let the guard declare a slow-but-alive host unreachable.
            mockProbes({
                'http://ministra.example/portal.php': {
                    reject: { message: 'HTTP Error: Not Found', status: 404 },
                },
                'http://ministra.example/server/load.php': {
                    resolve: { js: [{ id: '1', title: 'News' }] },
                },
            });

            await service.discover('http://ministra.example/c', MAC);

            expect(probeCalls()).toHaveLength(2);
            for (const [, payload] of probeCalls()) {
                expect(payload).toMatchObject({ skipConnectionGuard: true });
            }
        });

        it('probes anyway when clearing the guard fails', async () => {
            mockProbes({
                'http://panel.example/portal.php': {
                    resolve: { js: [{ id: '1', title: 'News' }] },
                },
            });
            sendIpcEvent.mockImplementationOnce(() =>
                Promise.reject(new Error('IPC unavailable'))
            );

            const outcome = await service.discover(
                'http://panel.example/c',
                MAC
            );

            expect(outcome).toMatchObject({ status: 'resolved' });
        });
    });

    it('falls through a 404 portal.php to server/load.php and classifies by handshake', async () => {
        mockProbes({
            'http://ministra.example/portal.php': {
                reject: { message: 'HTTP Error: Not Found', status: 404 },
            },
            'http://ministra.example/server/load.php': {
                resolve: 'Authorization failed.',
            },
        });
        authenticate.mockResolvedValue({
            token: 'TOKEN1',
            accountInfo: { login: 'user-1' },
        });

        const outcome = await service.discover(
            'http://ministra.example/c',
            MAC,
            { serialNumber: 'SN1' }
        );

        expect(outcome).toEqual({
            status: 'resolved',
            portalUrl: 'http://ministra.example/server/load.php',
            isFullStalkerPortal: true,
            token: 'TOKEN1',
            accountInfo: { login: 'user-1' },
        });
        expect(authenticate).toHaveBeenCalledWith(
            'http://ministra.example/server/load.php',
            MAC,
            { serialNumber: 'SN1' },
            // Import credentials ride along for portals that answer
            // get_profile with status 2 (login/password required).
            // A per-attempt abort signal: a timed-out authentication must
            // not send its get_profile behind the next candidate's back.
            { credentials: undefined, signal: expect.any(AbortSignal) }
        );
    });

    it('resolves a pasted canonical URL in full mode without probing portal.php first', async () => {
        mockProbes({
            'http://ministra.example/server/load.php': {
                resolve: 'Authorization failed.',
            },
        });
        authenticate.mockResolvedValue({ token: 'TOKEN2' });

        const outcome = await service.discover(
            'http://ministra.example/server/load.php',
            MAC
        );

        expect(outcome).toMatchObject({
            status: 'resolved',
            portalUrl: 'http://ministra.example/server/load.php',
            isFullStalkerPortal: true,
        });
        expect(probeCalls()).toHaveLength(1);
    });

    it('classifies a token-enforcing portal.php panel as a full portal', async () => {
        // Strict reseller panels exist; behavior beats the URL shape.
        mockProbes({
            'http://strict.example/portal.php': {
                resolve: 'Authorization failed.',
            },
        });
        authenticate.mockResolvedValue({ token: 'TOKEN3' });

        const outcome = await service.discover('http://strict.example/c', MAC);

        expect(outcome).toMatchObject({
            status: 'resolved',
            portalUrl: 'http://strict.example/portal.php',
            isFullStalkerPortal: true,
        });
    });

    it('reports auth-rejected when an endpoint demands auth we cannot complete', async () => {
        mockProbes({
            'http://ministra.example/portal.php': {
                reject: { message: 'HTTP Error: Not Found', status: 404 },
            },
            'http://ministra.example/server/load.php': {
                resolve: 'Authorization failed.',
            },
            'http://ministra.example/stalker_portal/server/load.php': {
                reject: { message: 'HTTP Error: Not Found', status: 404 },
            },
        });
        authenticate.mockRejectedValue(new Error('Profile error: blocked'));

        const outcome = await service.discover(
            'http://ministra.example/c',
            MAC
        );

        expect(outcome).toMatchObject({
            status: 'auth-rejected',
            portalUrl: 'http://ministra.example/server/load.php',
        });
    });

    it('treats an HTTP 401/403 probe answer as auth-required, not endpoint-absent', async () => {
        // Non-standard middlewares answer 401 where the stock server sends
        // HTTP 200 + plain text; skipping the candidate would abort imports
        // for portals that previously authenticated directly.
        mockProbes({
            'http://gated.example/portal.php': {
                reject: {
                    message: 'HTTP Error 401: Unauthorized',
                    status: 401,
                },
            },
        });
        authenticate.mockResolvedValue({ token: 'TOKEN4' });

        const outcome = await service.discover('http://gated.example/c', MAC);

        expect(outcome).toMatchObject({
            status: 'resolved',
            portalUrl: 'http://gated.example/portal.php',
            isFullStalkerPortal: true,
        });
        expect(authenticate).toHaveBeenCalledWith(
            'http://gated.example/portal.php',
            MAC,
            {},
            // A per-attempt abort signal: a timed-out authentication must
            // not send its get_profile behind the next candidate's back.
            { credentials: undefined, signal: expect.any(AbortSignal) }
        );
    });

    it('records a 401 candidate as auth-rejected when the handshake is refused', async () => {
        mockProbes({
            'http://gated.example/portal.php': {
                reject: { message: 'HTTP Error 403: Forbidden', status: 403 },
            },
            'http://gated.example/server/load.php': {
                reject: { message: 'HTTP Error 404: Not Found', status: 404 },
            },
            'http://gated.example/stalker_portal/server/load.php': {
                reject: { message: 'HTTP Error 404: Not Found', status: 404 },
            },
        });
        authenticate.mockRejectedValue(
            new Error('Handshake failed: No token received')
        );

        const outcome = await service.discover('http://gated.example/c', MAC);

        expect(outcome).toMatchObject({
            status: 'auth-rejected',
            portalUrl: 'http://gated.example/portal.php',
        });
    });

    it('rejects a candidate whose get_profile answers a structured denial', async () => {
        // The handshake can hand out a token whose profile call still
        // denies; accepting it would persist an unusable endpoint and skip
        // the healthy sibling.
        mockProbes({
            'http://mixed.example/portal.php': {
                resolve: 'Authorization failed.',
            },
            'http://mixed.example/server/load.php': {
                resolve: { js: [{ id: '1' }] },
            },
        });
        authenticate.mockResolvedValue({
            token: 'TOKEN-BAD',
            profileResponse: { js: { error: 'Invalid token' } },
        });

        const outcome = await service.discover('http://mixed.example/c', MAC);

        // Discovery moved on and resolved the healthy sibling instead.
        expect(outcome).toEqual({
            status: 'resolved',
            portalUrl: 'http://mixed.example/server/load.php',
            isFullStalkerPortal: false,
        });
    });

    it('reports unreachable when every candidate 404s', async () => {
        mockProbes({
            'http://empty.example/portal.php': {
                reject: { message: 'HTTP Error: Not Found', status: 404 },
            },
            'http://empty.example/server/load.php': {
                reject: { message: 'HTTP Error: Not Found', status: 404 },
            },
            'http://empty.example/stalker_portal/server/load.php': {
                reject: { message: 'HTTP Error: Not Found', status: 404 },
            },
        });

        const outcome = await service.discover('http://empty.example/c', MAC);

        expect(outcome).toEqual({ status: 'unreachable' });
    });

    it('stops probing after a network-level failure — all candidates share the host', async () => {
        // Post-IPC, a network failure carries no resolvable HTTP status:
        // ipcRenderer strips the object shape and the message has no
        // "HTTP Error NNN" marker.
        mockProbes({
            'http://down.example/portal.php': {
                reject: new Error(
                    "Error invoking remote method 'STALKER_REQUEST': connect ECONNREFUSED"
                ),
            },
        });

        const outcome = await service.discover('http://down.example/c', MAC);

        expect(outcome).toEqual({ status: 'unreachable' });
        expect(probeCalls()).toHaveLength(1);
    });

    it('keeps probing past a candidate timeout — one handler can hang while siblings work', async () => {
        mockProbes({
            'http://slow.example/portal.php': {
                reject: new Error(
                    "Error invoking remote method 'STALKER_REQUEST': timeout of 15000ms exceeded"
                ),
            },
            'http://slow.example/server/load.php': {
                resolve: { js: [] },
            },
        });

        const outcome = await service.discover('http://slow.example/c', MAC);

        expect(outcome).toEqual({
            status: 'resolved',
            portalUrl: 'http://slow.example/server/load.php',
            isFullStalkerPortal: false,
        });
    });

    it('keeps probing past an endpoint-specific 5xx — the host answered', async () => {
        // One broken handler (a dead portal.php returning 500) must not
        // hide a healthy sibling endpoint on the same host.
        mockProbes({
            'http://flaky.example/portal.php': {
                reject: {
                    message: 'HTTP Error 500: Internal Server Error',
                    status: 500,
                },
            },
            'http://flaky.example/server/load.php': {
                resolve: 'Authorization failed.',
            },
        });
        authenticate.mockResolvedValue({ token: 'TOKEN5' });

        const outcome = await service.discover('http://flaky.example/c', MAC);

        expect(outcome).toMatchObject({
            status: 'resolved',
            portalUrl: 'http://flaky.example/server/load.php',
            isFullStalkerPortal: true,
        });
    });

    it('skips endpoints that answer with something that is not a portal', async () => {
        mockProbes({
            'http://mixed.example/portal.php': {
                resolve: '<html>It works!</html>',
            },
            'http://mixed.example/server/load.php': {
                resolve: { js: [] },
            },
        });

        const outcome = await service.discover('http://mixed.example/c', MAC);

        expect(outcome).toEqual({
            status: 'resolved',
            portalUrl: 'http://mixed.example/server/load.php',
            isFullStalkerPortal: false,
        });
    });

    it('aborts a timed-out authentication before advancing to the next candidate', async () => {
        jest.useFakeTimers();
        try {
            mockProbes({
                'http://slow.example/portal.php': {
                    resolve: 'Authorization failed.',
                },
            });

            let captured: AbortSignal | undefined;
            authenticate.mockImplementation(
                (_url, _mac, _identity, options) => {
                    captured = options?.signal;
                    // Hangs past the auth budget, like the real symptom.
                    return new Promise(() => undefined);
                }
            );

            const discovery = service.discover('http://slow.example/c', MAC);
            // Let the guard reset and the probe resolve so the auth attempt
            // actually starts.
            for (let i = 0; i < 6; i += 1) {
                await Promise.resolve();
            }

            jest.advanceTimersByTime(65_000);
            for (let i = 0; i < 6; i += 1) {
                await Promise.resolve();
            }

            // The abandoned attempt is cancelled, so its get_profile never
            // goes out to adopt the MAC's token behind a later candidate.
            expect(captured?.aborted).toBe(true);

            // …and discovery does not RACE it: a request already dispatched
            // cannot be un-sent, so the run drains it (bounded) instead of
            // probing the next candidate while it may still land.
            jest.advanceTimersByTime(15_000);
            // Outcome shape is unchanged: a timed-out confirmation is still
            // reported as a refusal of that endpoint.
            await expect(discovery).resolves.toMatchObject({
                status: 'auth-rejected',
                portalUrl: 'http://slow.example/portal.php',
            });
        } finally {
            jest.useRealTimers();
        }
    });

    it('drains an abandoned attempt instead of probing the next candidate', async () => {
        jest.useFakeTimers();
        try {
            // Two candidates both answer "auth required", so a resolved first
            // attempt would stop the run — only a timed-out one advances.
            mockProbes({
                'http://slow.example/portal.php': {
                    resolve: 'Authorization failed.',
                },
                'http://slow.example/server/load.php': {
                    resolve: 'Authorization failed.',
                },
            });

            let settleFirst: (() => void) | undefined;
            authenticate
                .mockImplementationOnce(
                    () =>
                        new Promise((_resolve, reject) => {
                            settleFirst = () => reject(new Error('late'));
                        })
                )
                .mockResolvedValue({ token: 'SECOND' });

            const discovery = service.discover('http://slow.example/c', MAC);
            for (let i = 0; i < 6; i += 1) {
                await Promise.resolve();
            }

            jest.advanceTimersByTime(65_000);
            for (let i = 0; i < 6; i += 1) {
                await Promise.resolve();
            }

            // The first attempt is still on the wire: the second candidate
            // must NOT have been authenticated yet, or its token could be
            // invalidated by the first one's late get_profile.
            expect(authenticate).toHaveBeenCalledTimes(1);

            // Once it settles, the run continues immediately.
            settleFirst?.();
            for (let i = 0; i < 10; i += 1) {
                await Promise.resolve();
            }
            expect(authenticate).toHaveBeenCalledTimes(2);
            await expect(discovery).resolves.toMatchObject({
                status: 'resolved',
            });
        } finally {
            jest.useRealTimers();
        }
    });

    it('preserves a later abandoned attempt over an earlier ordinary rejection', async () => {
        jest.useFakeTimers();
        try {
            mockProbes({
                'http://mixed.example/portal.php': {
                    resolve: 'Authorization failed.',
                },
                'http://mixed.example/server/load.php': {
                    resolve: 'Authorization failed.',
                },
            });
            authenticate
                .mockRejectedValueOnce(new Error('first refused'))
                .mockImplementationOnce(() => new Promise(() => undefined));

            const discovery = service.discover('http://mixed.example/c', MAC);
            for (let i = 0; i < 20; i += 1) {
                await Promise.resolve();
            }
            expect(authenticate).toHaveBeenCalledTimes(2);

            jest.advanceTimersByTime(65_001);
            for (let i = 0; i < 20; i += 1) {
                await Promise.resolve();
            }
            jest.advanceTimersByTime(15_001);
            for (let i = 0; i < 20; i += 1) {
                await Promise.resolve();
            }

            await expect(discovery).resolves.toMatchObject({
                status: 'auth-rejected',
                portalUrl: 'http://mixed.example/server/load.php',
                abandonedInFlight: true,
                abandonedAuthenticationSettled: expect.any(Promise),
            });
        } finally {
            jest.useRealTimers();
        }
    });

    it('stops discovery when the drain deadline expires with the attempt still live', async () => {
        jest.useFakeTimers();
        try {
            // Cancellation is cooperative: neither transport can pull a
            // request off the wire. An attempt still unsettled 80 s in may
            // yet land its `get_profile`, which adopts the MAC's token
            // portal-side — so probing on would stake the next candidate's
            // freshly issued session on a request nobody can recall.
            mockProbes({
                'http://hung.example/portal.php': {
                    resolve: 'Authorization failed.',
                },
                'http://hung.example/server/load.php': {
                    resolve: 'Authorization failed.',
                },
            });

            let settleAuthentication: () => void = () => undefined;
            authenticate
                .mockImplementationOnce(
                    () =>
                        new Promise((resolve) => {
                            settleAuthentication = () =>
                                resolve({ token: 'ABANDONED' });
                        })
                )
                .mockResolvedValue({ token: 'SECOND' });

            const discovery = service.discover('http://hung.example/c', MAC);
            for (let i = 0; i < 6; i += 1) {
                await Promise.resolve();
            }

            jest.advanceTimersByTime(65_000);
            for (let i = 0; i < 6; i += 1) {
                await Promise.resolve();
            }
            jest.advanceTimersByTime(15_000);
            for (let i = 0; i < 10; i += 1) {
                await Promise.resolve();
            }

            const outcome = await discovery;
            expect(outcome).toMatchObject({
                status: 'auth-rejected',
                abandonedInFlight: true,
            });
            // The second candidate was never authenticated.
            expect(authenticate).toHaveBeenCalledTimes(1);

            if (outcome.status !== 'auth-rejected') {
                throw new Error('Expected an authentication rejection');
            }
            expect(outcome.abandonedAuthenticationSettled).toBeDefined();
            let abandonedSettled = false;
            void outcome.abandonedAuthenticationSettled?.then(() => {
                abandonedSettled = true;
            });
            await Promise.resolve();
            expect(abandonedSettled).toBe(false);

            settleAuthentication();
            await outcome.abandonedAuthenticationSettled;
            expect(abandonedSettled).toBe(true);
        } finally {
            jest.useRealTimers();
        }
    });

    describe('portal page reached through redirects', () => {
        // The host redirects every path to its root, and the root redirects
        // to the HTML portal page on another node. The transport reports that
        // page as a marker carrying the address the redirects ended on.
        const PAGE = {
            resolve: {
                stalkerPortalPage:
                    'http://node.example.invalid/stalker_portal/c/',
            },
        };

        it('probes the API beside the portal page and resolves it', async () => {
            mockProbes({
                'http://entry.example.invalid/portal.php': PAGE,
                'http://entry.example.invalid/server/load.php': PAGE,
                'http://entry.example.invalid/stalker_portal/server/load.php':
                    PAGE,
                'http://node.example.invalid/stalker_portal/server/load.php': {
                    resolve: { stalkerAuthFailure: 'Authorization failed.' },
                },
            });
            authenticate.mockResolvedValue({ token: 'TOKEN-PAGE' });

            const outcome = await service.discover(
                'http://entry.example.invalid/c/',
                MAC
            );

            expect(outcome).toMatchObject({
                status: 'resolved',
                portalUrl:
                    'http://node.example.invalid/stalker_portal/server/load.php',
                isFullStalkerPortal: true,
                token: 'TOKEN-PAGE',
            });
            // The entered address keeps priority; the derived endpoint is
            // probed only after every original candidate.
            expect(
                probeCalls().map(
                    ([, payload]) => (payload as { url: string }).url
                )
            ).toEqual([
                'http://entry.example.invalid/portal.php',
                'http://entry.example.invalid/server/load.php',
                'http://entry.example.invalid/stalker_portal/server/load.php',
                'http://node.example.invalid/stalker_portal/server/load.php',
            ]);
            expect(authenticate).toHaveBeenCalledWith(
                'http://node.example.invalid/stalker_portal/server/load.php',
                MAC,
                {},
                expect.anything()
            );
        });

        it('keeps the entered candidates first when one of them answers', async () => {
            mockProbes({
                'http://entry.example.invalid/portal.php': PAGE,
                'http://entry.example.invalid/server/load.php': {
                    resolve: { js: [{ id: '1', title: 'News' }] },
                },
            });

            const outcome = await service.discover(
                'http://entry.example.invalid',
                MAC
            );

            expect(outcome).toEqual({
                status: 'resolved',
                portalUrl: 'http://entry.example.invalid/server/load.php',
                isFullStalkerPortal: false,
            });
            expect(probeCalls()).toHaveLength(2);
        });

        it('tries the learned endpoint after an entered candidate fails to connect', async () => {
            mockProbes({
                'http://entry.example.invalid/portal.php': PAGE,
                'http://entry.example.invalid/server/load.php': {
                    reject: new Error('connect ECONNREFUSED'),
                },
                'http://entry.example.invalid/stalker_portal/server/load.php':
                    PAGE,
                'http://node.example.invalid/stalker_portal/server/load.php': {
                    resolve: { js: [] },
                },
            });

            expect(
                await service.discover('http://entry.example.invalid/c', MAC)
            ).toEqual({
                status: 'resolved',
                portalUrl:
                    'http://node.example.invalid/stalker_portal/server/load.php',
                isFullStalkerPortal: false,
            });
            expect(probeCalls()).toHaveLength(4);
        });

        it.each([
            [
                'a different host when login credentials are configured',
                'https://node.example.invalid',
                { username: 'test-user', password: 'test-password' },
            ],
            [
                'an HTTPS-to-HTTP downgrade',
                'http://entry.example.invalid',
                undefined,
            ],
        ])(
            'does not probe %s',
            async (_scenario, landingOrigin, credentials) => {
                const page = {
                    resolve: {
                        stalkerPortalPage: `${landingOrigin}/stalker_portal/c/`,
                    },
                };
                mockProbes({
                    'https://entry.example.invalid/portal.php': page,
                    'https://entry.example.invalid/server/load.php': page,
                    'https://entry.example.invalid/stalker_portal/server/load.php':
                        page,
                    [`${landingOrigin}/stalker_portal/server/load.php`]: {
                        resolve: {
                            stalkerAuthFailure: 'Authorization failed.',
                        },
                    },
                });
                authenticate.mockResolvedValue({ token: 'TOKEN-PAGE' });

                expect(
                    await service.discover(
                        'https://entry.example.invalid/c',
                        MAC,
                        {},
                        { credentials }
                    )
                ).toEqual({ status: 'unreachable' });
                expect(probeCalls()).toHaveLength(3);
                expect(authenticate).not.toHaveBeenCalled();
            }
        );

        it('derives candidates from one portal page only', async () => {
            // Every derived candidate lands on yet another portal page; that
            // must not start another round of derivation.
            const OTHER_PAGE = {
                resolve: {
                    stalkerPortalPage: 'http://other.example.invalid/c/',
                },
            };
            mockProbes({
                'http://entry.example.invalid/server/load.php': PAGE,
                'http://entry.example.invalid/portal.php': PAGE,
                'http://entry.example.invalid/stalker_portal/server/load.php':
                    PAGE,
                'http://node.example.invalid/stalker_portal/server/load.php':
                    OTHER_PAGE,
                'http://node.example.invalid/stalker_portal/portal.php':
                    OTHER_PAGE,
            });

            const outcome = await service.discover(
                'http://entry.example.invalid/server/load.php',
                MAC
            );

            expect(outcome).toEqual({ status: 'unreachable' });
            expect(
                probeCalls().map(
                    ([, payload]) => (payload as { url: string }).url
                )
            ).toEqual([
                'http://entry.example.invalid/server/load.php',
                'http://entry.example.invalid/portal.php',
                'http://entry.example.invalid/stalker_portal/server/load.php',
                'http://node.example.invalid/stalker_portal/server/load.php',
                'http://node.example.invalid/stalker_portal/portal.php',
            ]);
            expect(authenticate).not.toHaveBeenCalled();
        });

        it('treats plain HTML without a portal page address as before', async () => {
            const HTML = { resolve: '<html><body>Welcome</body></html>' };
            mockProbes({
                'http://entry.example.invalid/portal.php': HTML,
                'http://entry.example.invalid/server/load.php': HTML,
                'http://entry.example.invalid/stalker_portal/server/load.php':
                    HTML,
            });

            const outcome = await service.discover(
                'http://entry.example.invalid/c',
                MAC
            );

            expect(outcome).toEqual({ status: 'unreachable' });
            expect(probeCalls()).toHaveLength(3);
        });
    });
});
