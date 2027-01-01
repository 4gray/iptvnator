import { TestBed } from '@angular/core/testing';
import { signalStore } from '@ngrx/signals';
import {
    XTREAM_DATA_SOURCE,
    XtreamPlaylistData,
} from '../../data-sources/xtream-data-source.interface';
import { XtreamApiService } from '../../services/xtream-api.service';
import { withPortal } from './with-portal.feature';

jest.mock('@iptvnator/portal/shared/util', () => ({
    createLogger: () => ({
        error: jest.fn(),
    }),
}));

const PLAYLIST: XtreamPlaylistData = {
    id: 'playlist-1',
    name: 'Portal',
    password: 'pass',
    serverUrl: 'https://example.com',
    type: 'xtream',
    username: 'user',
};

const PLAYLIST_CONNECTION = {
    serverUrl: PLAYLIST.serverUrl,
    username: PLAYLIST.username,
    password: PLAYLIST.password,
};

// 2026-09-06 19:30:00 UTC
const SERVER_EPOCH = 1_788_723_000;

const TestPortalStore = signalStore(withPortal());

function deferred<T>() {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>((resolvePromise) => {
        resolve = resolvePromise;
    });
    return { promise, resolve };
}

describe('withPortal', () => {
    let store: InstanceType<typeof TestPortalStore>;
    let apiService: {
        getAccountInfo: jest.Mock;
    };
    let rememberServerTimezone: jest.Mock;
    let getPlaylist: jest.Mock;
    let createPlaylist: jest.Mock;

    beforeEach(() => {
        apiService = {
            getAccountInfo: jest.fn(),
        };
        rememberServerTimezone = jest.fn().mockResolvedValue(undefined);
        getPlaylist = jest.fn();
        createPlaylist = jest.fn().mockResolvedValue(undefined);

        TestBed.configureTestingModule({
            providers: [
                TestPortalStore,
                {
                    provide: XtreamApiService,
                    useValue: apiService,
                },
                {
                    provide: XTREAM_DATA_SOURCE,
                    useValue: {
                        getPlaylist,
                        createPlaylist,
                        rememberServerTimezone,
                    },
                },
            ],
        });

        store = TestBed.inject(TestPortalStore);
        store.setCurrentPlaylist(PLAYLIST);
    });

    describe('playlist loading', () => {
        beforeEach(() => {
            store.setPlaylistId(PLAYLIST.id);
        });

        it('refreshes the selected playlist from storage while its owner is unchanged', async () => {
            const refreshed = { ...PLAYLIST, name: 'Renamed portal' };
            getPlaylist.mockResolvedValue(refreshed);

            await store.fetchPlaylist();

            expect(store.currentPlaylist()).toEqual(refreshed);
        });

        it('ignores a playlist response after switching to another portal', async () => {
            const answer = deferred<XtreamPlaylistData>();
            getPlaylist.mockReturnValue(answer.promise);
            const pending = store.fetchPlaylist();
            const other = { ...PLAYLIST, id: 'playlist-2' };
            store.setPlaylistId(other.id);
            store.setCurrentPlaylist(other);

            answer.resolve(PLAYLIST);
            await pending;

            expect(store.playlistId()).toBe(other.id);
            expect(store.currentPlaylist()).toEqual(other);
        });

        it.each(['setCurrentPlaylist', 'updatePlaylist'] as const)(
            'keeps same-id connection edits made with %s while a playlist load is pending',
            async (updateMethod) => {
                const answer = deferred<XtreamPlaylistData>();
                getPlaylist.mockReturnValue(answer.promise);
                const pending = store.fetchPlaylist();
                const edited = {
                    ...PLAYLIST,
                    serverUrl: 'https://moved.example.com',
                    userAgent: 'New player',
                };
                store[updateMethod](edited);

                answer.resolve(PLAYLIST);
                await pending;

                expect(store.currentPlaylist()).toEqual(edited);
            }
        );

        it('does not repopulate a reset portal from a pending playlist load', async () => {
            const answer = deferred<XtreamPlaylistData>();
            getPlaylist.mockReturnValue(answer.promise);
            const pending = store.fetchPlaylist();
            store.resetPortal();

            answer.resolve(PLAYLIST);
            await pending;

            expect(store.playlistId()).toBeNull();
            expect(store.currentPlaylist()).toBeNull();
        });

        it('keeps a newer refresh when two reads of the same playlist finish out of order', async () => {
            const first = deferred<XtreamPlaylistData>();
            const second = deferred<XtreamPlaylistData>();
            getPlaylist
                .mockReturnValueOnce(first.promise)
                .mockReturnValueOnce(second.promise);
            const firstPending = store.fetchPlaylist();
            const secondPending = store.fetchPlaylist();
            const refreshed = { ...PLAYLIST, name: 'Renamed portal' };
            second.resolve(refreshed);
            await secondPending;
            first.resolve(PLAYLIST);
            await firstPending;

            expect(store.currentPlaylist()).toEqual(refreshed);
        });

        it('does not restore the old portal after pending playlist creation completes', async () => {
            const creation = deferred<void>();
            getPlaylist.mockResolvedValue(null);
            createPlaylist.mockReturnValue(creation.promise);
            const pending = store.fetchPlaylist();
            await Promise.resolve();
            expect(createPlaylist).toHaveBeenCalledWith(PLAYLIST);
            const other = { ...PLAYLIST, id: 'playlist-2' };
            store.setPlaylistId(other.id);
            store.setCurrentPlaylist(other);

            creation.resolve();
            await pending;

            expect(store.currentPlaylist()).toEqual(other);
        });
    });

    function respondWith(serverInfo: Record<string, unknown> | undefined) {
        apiService.getAccountInfo.mockResolvedValue({
            user_info: {
                auth: 1,
                exp_date: '0',
                status: 'Active',
            },
            ...(serverInfo ? { server_info: serverInfo } : {}),
        });
    }

    it('accepts lowercase active account status and unlimited expiration', async () => {
        apiService.getAccountInfo.mockResolvedValue({
            user_info: {
                auth: 1,
                exp_date: '0',
                status: 'active',
            },
        });

        store.setCurrentPlaylist({
            ...PLAYLIST,
            userAgent:
                ' Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ',
        });
        await expect(store.checkPortalStatus()).resolves.toBe('active');
        expect(apiService.getAccountInfo).toHaveBeenCalledWith(
            expect.objectContaining({
                userAgent:
                    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
            }),
            // The source's own screen reports a failure; no toast on top.
            { suppressErrorLog: true }
        );
        expect(store.portalStatus()).toBe('active');
    });

    it('knows the status only once the current playlist was answered for', async () => {
        store.setCurrentPlaylist(PLAYLIST);
        const answer = deferred<unknown>();
        apiService.getAccountInfo.mockReturnValue(answer.promise);

        const check = store.checkPortalStatus();
        expect(store.isPortalStatusKnown()).toBe(false);
        answer.resolve({ user_info: { auth: 1, status: 'Active' } });
        await check;
        expect(store.isPortalStatusKnown()).toBe(true);

        store.resetPortal();
        expect(store.isPortalStatusKnown()).toBe(false);

        store.setCurrentPlaylist(PLAYLIST);
        apiService.getAccountInfo.mockRejectedValue(new Error('offline'));
        await expect(store.checkPortalStatus()).resolves.toBe('unavailable');
        expect(store.isPortalStatusKnown()).toBe(true);
    });

    it('keeps the expiry date of an expired account for the off-air screen', async () => {
        apiService.getAccountInfo.mockResolvedValue({
            user_info: {
                auth: 1,
                exp_date: '1764460800',
                status: 'Expired',
            },
        });

        await expect(store.checkPortalStatus()).resolves.toBe('expired');
        expect(store.portalExpiresAtSeconds()).toBe(1764460800);
    });

    it('has no expiry date for an unlimited account', async () => {
        apiService.getAccountInfo.mockResolvedValue({
            user_info: { auth: 1, exp_date: '0', status: 'Active' },
        });

        await store.checkPortalStatus();
        expect(store.portalExpiresAtSeconds()).toBeNull();
    });

    it('stores allowed output formats from account info on the current playlist', async () => {
        apiService.getAccountInfo.mockResolvedValue({
            user_info: {
                allowed_output_formats: ['m3u8'],
                auth: 1,
                exp_date: '0',
                status: 'Active',
            },
        });

        await store.checkPortalStatus();

        expect(store.currentPlaylist()?.allowedOutputFormats).toEqual(['m3u8']);
    });

    it('clears stale allowed output formats when account info omits them', async () => {
        store.setCurrentPlaylist({
            ...PLAYLIST,
            allowedOutputFormats: ['m3u8'],
        });
        apiService.getAccountInfo.mockResolvedValue({
            user_info: {
                auth: 1,
                exp_date: '0',
                status: 'Active',
            },
        });

        await store.checkPortalStatus();

        expect(store.currentPlaylist()?.allowedOutputFormats).toBeUndefined();
    });

    describe('server timezone (issue #1562)', () => {
        it('keeps the learned IANA timezone in the store AND hands it to the data source for the stored row', async () => {
            respondWith({ timezone: 'Europe/London' });

            await store.checkPortalStatus();

            expect(store.currentPlaylist()?.serverTimezone).toBe(
                'Europe/London'
            );
            expect(rememberServerTimezone).toHaveBeenCalledWith(
                PLAYLIST.id,
                PLAYLIST_CONNECTION,
                'Europe/London'
            );
        });

        it('derives a fixed offset from the panel clock when the timezone name is unusable', async () => {
            respondWith({
                timezone: 'UTC+3',
                time_now: '2026-09-06 22:30:00',
                timestamp_now: SERVER_EPOCH,
            });

            await store.checkPortalStatus();

            expect(store.currentPlaylist()?.serverTimezone).toBe('UTC+03:00');
            expect(rememberServerTimezone).toHaveBeenCalledWith(
                PLAYLIST.id,
                PLAYLIST_CONNECTION,
                'UTC+03:00'
            );
        });

        it('offers the value to the data source even when the store already carries it', async () => {
            // The store cannot know whether the ROW has it (a transient
            // write failure leaves them apart); the data source decides.
            store.setCurrentPlaylist({ ...PLAYLIST, serverTimezone: 'UTC' });
            respondWith({ timezone: 'UTC' });

            await store.checkPortalStatus();

            expect(rememberServerTimezone).toHaveBeenCalledWith(
                PLAYLIST.id,
                PLAYLIST_CONNECTION,
                'UTC'
            );
        });

        it('keeps the previously known timezone when the response carries no usable clock', async () => {
            store.setCurrentPlaylist({
                ...PLAYLIST,
                serverTimezone: 'Europe/London',
            });
            respondWith({ timezone: '' });

            await store.checkPortalStatus();

            expect(store.currentPlaylist()?.serverTimezone).toBe(
                'Europe/London'
            );
            expect(rememberServerTimezone).not.toHaveBeenCalled();
        });

        it('hands a late answer to the data source under the playlist and connection that asked, never the one selected meanwhile', async () => {
            const other: XtreamPlaylistData = {
                ...PLAYLIST,
                id: 'playlist-2',
                name: 'Other portal',
                serverUrl: 'https://other.example.com',
            };
            let answer!: (value: unknown) => void;
            apiService.getAccountInfo.mockReturnValue(
                new Promise((resolve) => {
                    answer = resolve;
                })
            );

            const pending = store.checkPortalStatus();
            store.setCurrentPlaylist(other);
            answer({
                user_info: { auth: 1, exp_date: '0', status: 'Active' },
                server_info: { timezone: 'Europe/London' },
            });

            // The answer describes A; callers gating content init on the
            // result get the store's verdict about B instead.
            await expect(pending).resolves.toBe('unavailable');
            expect(store.currentPlaylist()).toEqual(other);
            expect(store.portalStatus()).toBe('unavailable');
            expect(rememberServerTimezone).toHaveBeenCalledWith(
                PLAYLIST.id,
                PLAYLIST_CONNECTION,
                'Europe/London'
            );
        });

        it('does not patch the store with a late answer when the playlist was edited in place meanwhile', async () => {
            let answer!: (value: unknown) => void;
            apiService.getAccountInfo.mockReturnValue(
                new Promise((resolve) => {
                    answer = resolve;
                })
            );

            const pending = store.checkPortalStatus();
            // Same id, new panel: the in-place edit flow.
            const moved: XtreamPlaylistData = {
                ...PLAYLIST,
                serverUrl: 'https://moved.example.com',
            };
            store.setCurrentPlaylist(moved);
            answer({
                user_info: { auth: 1, exp_date: '0', status: 'Active' },
                server_info: { timezone: 'Europe/London' },
            });

            await expect(pending).resolves.toBe('unavailable');
            expect(store.currentPlaylist()).toEqual(moved);
            expect(store.portalStatus()).toBe('unavailable');
            // The row-level guard belongs to the data source, which only
            // ever sees the ORIGINAL connection the answer came from.
            expect(rememberServerTimezone).toHaveBeenCalledWith(
                PLAYLIST.id,
                PLAYLIST_CONNECTION,
                'Europe/London'
            );
        });

        it('does not mark a playlist selected meanwhile unavailable for the earlier playlist’s failure', async () => {
            const other: XtreamPlaylistData = { ...PLAYLIST, id: 'playlist-2' };
            let fail!: (reason: unknown) => void;
            apiService.getAccountInfo.mockReturnValue(
                new Promise((_resolve, reject) => {
                    fail = reject;
                })
            );

            const pending = store.checkPortalStatus();
            store.setCurrentPlaylist(other);
            respondWith({ timezone: 'UTC' });
            await store.checkPortalStatus();
            expect(store.portalStatus()).toBe('active');

            fail(new Error('panel down'));

            // A's failure says nothing about B, so the caller gets B's verdict.
            await expect(pending).resolves.toBe('active');
            expect(store.portalStatus()).toBe('active');
        });

        it('still reports the portal status and retries on the next check when the data source rejects', async () => {
            rememberServerTimezone.mockRejectedValueOnce(
                new Error('storage unavailable')
            );
            respondWith({ timezone: 'Europe/London' });

            await expect(store.checkPortalStatus()).resolves.toBe('active');
            expect(store.currentPlaylist()?.serverTimezone).toBe(
                'Europe/London'
            );

            await store.checkPortalStatus();

            expect(rememberServerTimezone).toHaveBeenCalledTimes(2);
        });
    });
});
