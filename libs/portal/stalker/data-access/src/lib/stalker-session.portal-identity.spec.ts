import { TestBed } from '@angular/core/testing';
import { DataService, PlaylistsService } from '@iptvnator/services';
import { Playlist } from '@iptvnator/shared/interfaces';
import { of } from 'rxjs';
import { StalkerSessionService } from './stalker-session.service';
import { StalkerWatchdogController } from './stalker-watchdog.controller';

jest.mock('./stalker-edit-cross-context-reservation', () => ({
    acquireCrossContextEditReservation: async () => () => undefined,
}));

function deferred<T>() {
    let resolve!: (result: T) => void;
    const promise = new Promise<T>((complete) => {
        resolve = complete;
    });
    return { promise, resolve };
}

describe('StalkerSessionService portal identity', () => {
    const playlistA = {
        _id: 'playlist-a',
        portalUrl: 'https://portal.example.com/server/load.php',
        macAddress: '02:00:00:00:ab:cd',
        isFullStalkerPortal: true,
    } as Playlist;
    const playlistB = {
        ...playlistA,
        _id: 'playlist-b',
        portalUrl: 'https://PORTAL.example.com/server/load.php/',
    };

    let service: StalkerSessionService;
    let sendIpcEvent: jest.Mock;
    let getPlaylistById: jest.Mock;
    let updateStalkerSession: jest.Mock;

    beforeEach(() => {
        sendIpcEvent = jest.fn();
        getPlaylistById = jest.fn(() => of(undefined));
        updateStalkerSession = jest.fn(() => of(undefined));
        TestBed.configureTestingModule({
            providers: [
                StalkerSessionService,
                { provide: DataService, useValue: { sendIpcEvent } },
                {
                    provide: PlaylistsService,
                    useValue: {
                        getPlaylistById,
                        updateStalkerSession,
                    },
                },
            ],
        });
        service = TestBed.inject(StalkerSessionService);
    });

    it('uses the replacement token on a duplicate playlist without retrying', async () => {
        const events = { js: { events: [] } };
        let currentToken = 'initial-token';
        let handshakes = 0;
        sendIpcEvent.mockImplementation(async (_, { params, token }) => {
            switch (params.action) {
                case 'handshake':
                    handshakes += 1;
                    if (handshakes > 1) {
                        currentToken = 'replacement-token';
                    }
                    return { js: { token: currentToken, random: 'r' } };
                case 'get_profile':
                    return { js: {} };
                default:
                    return token === currentToken
                        ? events
                        : 'Authorization failed.';
            }
        });
        await service.ensureToken(playlistB);
        await service.refreshAccountProfile(playlistA);

        await expect(
            service.makeAuthenticatedRequest(
                playlistB,
                { type: 'stb', action: 'get_events' },
                false
            )
        ).resolves.toEqual(events);
        expect(handshakes).toBe(2);
    });

    it('shares a single handshake between concurrent duplicate playlists', async () => {
        sendIpcEvent.mockImplementation(async (_, { params }) =>
            params.action === 'handshake'
                ? { js: { token: 'shared-token', random: 'r' } }
                : { js: {} }
        );

        await expect(
            Promise.all([
                service.ensureToken(playlistA),
                service.ensureToken(playlistB),
            ])
        ).resolves.toEqual([
            expect.objectContaining({ token: 'shared-token' }),
            expect.objectContaining({ token: 'shared-token' }),
        ]);
        expect(
            sendIpcEvent.mock.calls.map(([, { params }]) => params.action)
        ).toEqual(['handshake', 'get_profile']);
    });

    it('rejects authentication superseded by a synced connection change', async () => {
        const applyTiming = jest.spyOn(
            StalkerWatchdogController.prototype,
            'applyProfileTiming'
        );
        try {
            let persisted = playlistA;
            getPlaylistById.mockImplementation(() => of(persisted));
            const handshakeStarted = deferred<void>();
            const handshake = deferred<{
                js: { token: string; random: string };
            }>();
            sendIpcEvent.mockImplementation(async (_, { url, params }) => {
                if (params.action === 'handshake') {
                    if (url === playlistA.portalUrl) {
                        handshakeStarted.resolve();
                        return handshake.promise;
                    }
                    return { js: { token: 'synced-live', random: 'r' } };
                }
                return url === playlistA.portalUrl
                    ? { js: { watchdog_timeout: 3600, timeslot: 9 } }
                    : { js: { watchdog_timeout: 30, timeslot: 3 } };
            });
            const pending = service.ensureToken(playlistA);
            await handshakeStarted.promise;
            const syncedPlaylist = {
                ...playlistA,
                portalUrl: 'https://synced.example.com/server/load.php',
                stalkerToken: 'synced-token',
                stalkerWatchdogTimeout: 30,
            };
            persisted = syncedPlaylist;

            await expect(
                service.ensureToken(syncedPlaylist)
            ).resolves.toMatchObject({ token: 'synced-live' });
            handshake.resolve({ js: { token: 'stale-token', random: 'r' } });

            await expect(pending).rejects.toThrow(
                'Stale Stalker playlist configuration'
            );
            expect(updateStalkerSession).not.toHaveBeenCalledWith(
                playlistA._id,
                expect.objectContaining({ stalkerToken: 'stale-token' })
            );
            expect(applyTiming).not.toHaveBeenCalledWith(playlistA._id, {
                watchdogTimeoutSeconds: 3600,
                timeslotSeconds: 9,
            });
        } finally {
            applyTiming.mockRestore();
        }
    });

    it('reuses a published import session on a duplicate without handshaking', async () => {
        service.publishImportedSession({
            ...playlistA,
            stalkerToken: 'imported-token',
            stalkerWatchdogTimeout: 90,
            stalkerTimeslot: 5,
        });

        await expect(service.ensureToken(playlistB)).resolves.toMatchObject({
            token: 'imported-token',
        });
        expect(sendIpcEvent).not.toHaveBeenCalled();
    });

    it.each(['repair', 'edit'] as const)(
        'authenticates a waiting sibling after the owner is claimed for %s',
        async (claim) => {
            getPlaylistById.mockImplementation((id) =>
                of(id === playlistA._id ? playlistA : undefined)
            );
            const handshakeStarted = deferred<void>();
            const handshake = deferred<{
                js: { token: string; random: string };
            }>();
            let handshakes = 0;
            sendIpcEvent.mockImplementation(async (_, { params }) => {
                if (params.action !== 'handshake') {
                    return { js: {} };
                }
                if (++handshakes === 1) {
                    handshakeStarted.resolve();
                    return handshake.promise;
                }
                return { js: { token: 'sibling-token', random: 'r' } };
            });

            const owner = expect(
                service.ensureToken(playlistA)
            ).rejects.toThrow('Stale Stalker playlist configuration');
            await handshakeStarted.promise;
            const sibling = service.ensureToken(playlistB);
            void sibling.catch(() => undefined);
            await new Promise((resolve) => setTimeout(resolve));
            const repair =
                claim === 'repair'
                    ? service.beginPortalRepairDiscovery(playlistA)
                    : undefined;
            const edit =
                claim === 'edit' ? service.beginEditDiscovery(playlistA) : null;
            handshake.resolve({ js: { token: 'aborted-token', random: 'r' } });

            try {
                await owner;
                if (repair) {
                    await repair.drained;
                    service.completePortalRepairDiscovery(repair);
                }
                if (edit) {
                    const fence = await edit;
                    await new Promise((resolve) => setTimeout(resolve));
                    expect(handshakes).toBe(1);
                    service.cancelEditDiscovery(fence);
                }
                await expect(sibling).resolves.toMatchObject({
                    token: 'sibling-token',
                });
                expect(handshakes).toBe(2);
            } finally {
                if (repair) {
                    service.completePortalRepairDiscovery(repair);
                }
                if (edit) {
                    service.cancelEditDiscovery(await edit);
                }
            }
        }
    );

    it('adopts a same-endpoint simple-to-full repair before a sibling can refresh', async () => {
        const simple = { ...playlistA, isFullStalkerPortal: false };
        const fence = service.beginPortalRepairDiscovery(simple);
        await fence.drained;
        let currentToken = 'discovery-token';
        const events = { js: { events: [] } };
        sendIpcEvent.mockImplementation(async (_, { params, token }) => {
            if (params.action === 'handshake') {
                currentToken = 'refreshed-token';
                return { js: { token: currentToken, random: 'r' } };
            }
            if (params.action === 'get_profile') return { js: {} };
            return token === currentToken ? events : 'Authorization failed.';
        });
        const refresh = service.refreshAccountProfile(playlistB);
        await new Promise((resolve) => setTimeout(resolve));
        service.adoptDiscoveredSession(simple._id, playlistA, {
            token: 'discovery-token',
        });
        service.completePortalRepairDiscovery(fence);
        await refresh;

        await expect(
            service.makeAuthenticatedRequest(
                playlistA,
                { type: 'watchdog', action: 'get_events' },
                false
            )
        ).resolves.toEqual(events);
    });

    it('drains and holds destination authentication while repair adopts there', async () => {
        const source = {
            ...playlistA,
            portalUrl: 'https://portal.example.com/portal.php',
        };
        const handshakeStarted = deferred<void>();
        const handshake = deferred<{
            js: { token: string; random: string };
        }>();
        let handshakes = 0;
        sendIpcEvent.mockImplementation(async (_, { params }) => {
            if (params.action === 'handshake') {
                handshakes += 1;
                handshakeStarted.resolve();
                return handshake.promise;
            }
            return { js: {} };
        });
        const refresh = service.refreshAccountProfile(playlistB);
        await handshakeStarted.promise;
        const fence = service.beginPortalRepairDiscovery(source);
        await fence.drained;

        const drain = service.includePortalRepairEndpoint(fence, playlistB);
        let drained = false;
        void drain.then(() => {
            drained = true;
        });
        await new Promise((resolve) => setTimeout(resolve));
        expect(drained).toBe(false);

        handshake.resolve({ js: { token: 'refresh-token', random: 'r' } });
        await drain;
        await refresh;
        const repaired = {
            ...source,
            portalUrl: playlistB.portalUrl,
            isFullStalkerPortal: true,
        };
        service.adoptDiscoveredSession(source._id, repaired, {
            token: 'discovery-token',
        });
        expect(service.getCachedToken(playlistB._id)).toBe('discovery-token');

        const blocked = service.refreshAccountProfile(playlistB);
        await new Promise((resolve) => setTimeout(resolve));
        expect(handshakes).toBe(1);
        service.completePortalRepairDiscovery(fence);
        await blocked;
        expect(handshakes).toBe(2);
    });

    it('lets a token-free sibling skip the portal repair wait but wait for its own repair', async () => {
        const simpleSibling = { ...playlistB, isFullStalkerPortal: false };
        const siblingRepair = service.beginPortalRepairDiscovery(playlistA);
        await siblingRepair.drained;
        try {
            await expect(service.ensureToken(simpleSibling)).resolves.toEqual({
                token: null,
            });
        } finally {
            service.completePortalRepairDiscovery(siblingRepair);
        }

        const ownRepair = service.beginPortalRepairDiscovery(simpleSibling);
        await ownRepair.drained;
        let resolved = false;
        const pending = service.ensureToken(simpleSibling).then((result) => {
            resolved = true;
            return result;
        });
        await new Promise((resolve) => setTimeout(resolve));
        expect(resolved).toBe(false);

        service.completePortalRepairDiscovery(ownRepair);
        await expect(pending).resolves.toEqual({ token: null });
    });

    it('authenticates separately for different MAC spellings sent to the portal', async () => {
        const sibling = { ...playlistB, macAddress: '02-00-00-00-AB-CD' };
        const sessions = new Map<string, string>();
        const handshakes: string[] = [];
        const events = { js: { events: [] } };
        sendIpcEvent.mockImplementation(
            async (_, { macAddress, params, token }) => {
                const key = macAddress.toLowerCase();
                if (params.action === 'handshake') {
                    handshakes.push(key);
                    return { js: { token: `token-${key}`, random: 'r' } };
                }
                if (params.action === 'get_profile') {
                    sessions.set(key, token);
                    return { js: {} };
                }
                return token && sessions.get(key) === token
                    ? events
                    : 'Authorization failed.';
            }
        );
        await service.ensureToken(playlistA);
        await expect(
            service.makeAuthenticatedRequest(
                sibling,
                { type: 'watchdog', action: 'get_events' },
                false
            )
        ).resolves.toEqual(events);
        expect(handshakes).toEqual([
            playlistA.macAddress,
            sibling.macAddress.toLowerCase(),
        ]);
    });

    it('does not share a token across accounts on the same portal and MAC', async () => {
        const authenticate = jest
            .spyOn(service, 'authenticate')
            .mockImplementation(async (_url, _mac, _identity, options) => ({
                token: options?.credentials?.username ?? 'first-account',
                reusedStoredToken: false,
            }));
        const secondAccount = { ...playlistB, username: 'second-account' };

        await expect(
            Promise.all([
                service.ensureToken(playlistA),
                service.ensureToken(secondAccount),
            ])
        ).resolves.toEqual([
            expect.objectContaining({ token: 'first-account' }),
            expect.objectContaining({ token: 'second-account' }),
        ]);
        expect(authenticate).toHaveBeenCalledTimes(2);
        expect(service.getCachedToken(playlistA._id)).toBe('first-account');
        expect(service.getCachedToken(playlistB._id)).toBe('second-account');
    });

    it('keeps each serial warmed across three alternating rounds', async () => {
        const first = { ...playlistA, stalkerSerialNumber: 'EXAMPLE-A' };
        const second = { ...playlistB, stalkerSerialNumber: 'EXAMPLE-B' };
        const handshakes: string[] = [];
        sendIpcEvent.mockImplementation(async (_, { params, serialNumber }) => {
            if (params.action === 'handshake') {
                handshakes.push(serialNumber);
                return { js: { token: `token-${serialNumber}`, random: 'r' } };
            }
            return { js: {} };
        });

        for (let round = 0; round < 3; round++) {
            await service.ensureToken(first);
            await service.ensureToken(second);
        }

        expect(handshakes).toEqual(['EXAMPLE-A', 'EXAMPLE-B']);
        expect(service.getCachedToken(first._id)).toBe('token-EXAMPLE-A');
        expect(service.getCachedToken(second._id)).toBe('token-EXAMPLE-B');
    });

    it.each(['cached', 'pending'] as const)(
        'applies shared watchdog timing when reusing a %s session',
        async (reuse) => {
            const applyTiming = jest.spyOn(
                StalkerWatchdogController.prototype,
                'applyProfileTiming'
            );
            try {
                sendIpcEvent.mockImplementation(async (_, { params }) =>
                    params.action === 'handshake'
                        ? { js: { token: 'shared-token', random: 'r' } }
                        : { js: { watchdog_timeout: 60, timeslot: 7 } }
                );
                const first = service.ensureToken(playlistA);
                if (reuse === 'cached') {
                    await first;
                }
                await Promise.all([first, service.ensureToken(playlistB)]);

                const timing = {
                    watchdogTimeoutSeconds: 60,
                    timeslotSeconds: 7,
                };
                expect(applyTiming).toHaveBeenCalledWith(playlistA._id, timing);
                expect(applyTiming).toHaveBeenCalledWith(playlistB._id, timing);
                expect(
                    sendIpcEvent.mock.calls.map(
                        ([, { params }]) => params.action
                    )
                ).toEqual(['handshake', 'get_profile']);
            } finally {
                applyTiming.mockRestore();
            }
        }
    );

    it('retires a failed token for both playlist rows on a no-retry request', async () => {
        service.setCachedToken(playlistA._id, 'expired-token', playlistA);
        await service.ensureToken(playlistB);
        sendIpcEvent.mockResolvedValue('Authorization failed.');

        await expect(
            service.makeAuthenticatedRequest(
                playlistB,
                { type: 'stb', action: 'get_events' },
                false
            )
        ).rejects.toThrow('Authorization failed.');

        expect(service.getCachedToken(playlistA._id)).toBeNull();
        expect(service.getCachedToken(playlistB._id)).toBeNull();
    });
});
