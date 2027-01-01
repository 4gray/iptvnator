import { signal } from '@angular/core';
import { NotificationService } from '@iptvnator/services/notifications';
import { LazySnackBar } from '@iptvnator/services/lazy-snack-bar';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { Store } from '@ngrx/store';
import { TranslateService } from '@ngx-translate/core';
import { of, throwError } from 'rxjs';
import { XtreamSelectedCatalogRefreshService } from '@iptvnator/services/xtream-catalog-refresh';
import { DialogService } from '@iptvnator/ui/components';
import {
    DataService,
    DatabaseService,
    DbOperationEvent,
    PlaybackPositionService,
    PlaylistsService,
    RuntimeCapabilitiesService,
    SettingsStore,
    SourceActivityService,
} from '@iptvnator/services';
import { PlaylistRefreshService } from '@iptvnator/services/playlist-refresh';
import { ChannelActions, PlaylistActions } from '@iptvnator/m3u-state';
import {
    CONNECTIVITY_GUARD_RESET,
    ELECTRON_BRIDGE_SECURITY_ERROR_CODES,
    PLAYLIST_UPDATE,
    Playlist,
    PlaylistMeta,
    SECURITY_ERROR_PREFIX,
} from '@iptvnator/shared/interfaces';
import {
    RENDERER_PERFORMANCE_PHASE_HOOK_KEY,
    type RendererPerformancePhaseEvent,
} from '@iptvnator/shared/logging';
import { PlaylistContextFacade } from '@iptvnator/playlist/shared/util';
import { PlaylistRefreshActionService } from './playlist-refresh-action.service';

const ERROR_TOAST = expect.objectContaining({
    politeness: 'assertive',
    panelClass: expect.arrayContaining(['app-notification--error']),
});

const performanceHookSymbol = Symbol.for(RENDERER_PERFORMANCE_PHASE_HOOK_KEY);

function setPerformanceHook(
    hook: ((event: RendererPerformancePhaseEvent) => void) | null
): void {
    const target = globalThis as unknown as Record<symbol, unknown>;
    if (hook === null) {
        delete target[performanceHookSymbol];
    } else {
        target[performanceHookSymbol] = hook;
    }
}

function createDeferred<T>() {
    let resolve!: (value: T) => void;
    let reject!: (reason?: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
    });

    return { promise, resolve, reject };
}

function createAbortError(): Error {
    const error = new Error('Cancelled');
    error.name = 'AbortError';
    return error;
}

function createPlaylistMeta(
    overrides: Partial<PlaylistMeta> = {}
): PlaylistMeta {
    return {
        _id: 'playlist-1',
        title: 'Xtream Playlist',
        serverUrl: 'http://localhost:8080',
        username: 'demo',
        password: 'secret',
        ...overrides,
    } as PlaylistMeta;
}

describe('PlaylistRefreshActionService', () => {
    const inPlaceRefresh = {
        progress: signal<unknown>(null),
        refresh: jest.fn(),
    };
    let service: PlaylistRefreshActionService;
    let databaseService: {
        readAppState: jest.Mock;
        setAppState: jest.Mock;
        getXtreamImportStatus: jest.Mock;
        getAllXtreamCategories: jest.Mock;
        createOperationId: jest.Mock;
        deleteXtreamPlaylistContent: jest.Mock;
        updateXtreamPlaylistDetails: jest.Mock;
    };
    let dataService: {
        sendIpcEvent: jest.Mock;
    };
    let dialogService: {
        openConfirmDialog: jest.Mock;
    };
    let router: {
        navigate: jest.Mock;
    };
    let snackBar: {
        open: jest.Mock;
    };
    let store: {
        dispatch: jest.Mock;
    };
    let playlistRefreshService: {
        refreshPlaylist: jest.Mock;
    };
    let playlistsService: {
        updatePlaylist: jest.Mock;
    };
    let playbackPositionService: {
        getAllPlaybackPositions: jest.Mock;
    };
    let settingsStore: {
        getSettings: jest.Mock;
        getTrustOptions: jest.Mock;
        updateSettings: jest.Mock;
    };
    let runtime: {
        supportsPlaylistRefresh: boolean;
        supportsXtreamSqliteDataSource: boolean;
    };
    let routeProvider: ReturnType<
        typeof signal<'playlists' | 'xtreams' | null>
    >;
    let resolvedPlaylistId: ReturnType<typeof signal<string | null>>;

    beforeEach(() => {
        localStorage.clear();
        // The Xtream cases below cover the refresh that clears first; the
        // in-place case removes the switch again.
        localStorage.setItem('iptvnator.xtreamRefreshInPlace', 'off');
        inPlaceRefresh.progress.set(null);
        inPlaceRefresh.refresh.mockReset();

        databaseService = {
            readAppState: jest.fn().mockResolvedValue({ value: null }),
            setAppState: jest.fn().mockResolvedValue(true),
            getXtreamImportStatus: jest.fn().mockResolvedValue('completed'),
            getAllXtreamCategories: jest
                .fn()
                .mockImplementation(async (_id, type) =>
                    type === 'live'
                        ? [{ xtream_id: 404, type: 'live', hidden: true }]
                        : []
                ),
            createOperationId: jest.fn((prefix: string) => `${prefix}-op`),
            deleteXtreamPlaylistContent: jest.fn().mockResolvedValue({
                success: true,
                favorites: [
                    {
                        xtreamId: 101,
                        contentType: 'live',
                    },
                    {
                        xtreamId: 202,
                        contentType: 'movie',
                    },
                ],
                recentlyViewed: [
                    {
                        xtreamId: 303,
                        contentType: 'series',
                        viewedAt: '2026-04-04T08:00:00.000Z',
                    },
                ],
                hiddenCategories: [{ xtreamId: 404, categoryType: 'live' }],
            }),
            updateXtreamPlaylistDetails: jest.fn().mockResolvedValue(true),
        };
        dataService = {
            sendIpcEvent: jest.fn(),
        };
        dialogService = {
            openConfirmDialog: jest.fn(),
        };
        router = {
            navigate: jest.fn().mockResolvedValue(true),
        };
        snackBar = {
            open: jest.fn(async () => ({
                onAction: () => of(undefined),
            })),
        };
        store = {
            dispatch: jest.fn(),
        };
        playlistRefreshService = {
            refreshPlaylist: jest.fn(),
        };
        playbackPositionService = {
            getAllPlaybackPositions: jest.fn().mockResolvedValue([]),
        };
        settingsStore = {
            getSettings: jest.fn(() => ({
                trustedInsecureTlsHosts: ['playlist.local'],
            })),
            getTrustOptions: jest.fn(() => ({
                trustedPrivateNetworkEpgUrls: [],
                trustedInsecureTlsHosts: ['playlist.local'],
            })),
            updateSettings: jest.fn().mockResolvedValue(undefined),
        };
        runtime = {
            supportsPlaylistRefresh: true,
            supportsXtreamSqliteDataSource: true,
        };
        routeProvider = signal<'playlists' | 'xtreams' | null>('xtreams');
        resolvedPlaylistId = signal<string | null>(null);
        playlistsService = {
            updatePlaylist: jest.fn((_id: string, playlist: Playlist) =>
                of(playlist)
            ),
        };

        TestBed.configureTestingModule({
            providers: [
                PlaylistRefreshActionService,
                {
                    provide: XtreamSelectedCatalogRefreshService,
                    useValue: inPlaceRefresh,
                },
                {
                    provide: Router,
                    useValue: router,
                },
                {
                    provide: Store,
                    useValue: store,
                },
                {
                    provide: TranslateService,
                    useValue: {
                        instant: jest.fn((key: string) => key),
                    },
                },
                {
                    provide: LazySnackBar,
                    useValue: snackBar,
                },
                {
                    provide: DialogService,
                    useValue: dialogService,
                },
                {
                    provide: DatabaseService,
                    useValue: databaseService,
                },
                {
                    provide: DataService,
                    useValue: dataService,
                },
                {
                    provide: PlaylistRefreshService,
                    useValue: playlistRefreshService,
                },
                {
                    provide: PlaybackPositionService,
                    useValue: playbackPositionService,
                },
                {
                    provide: PlaylistsService,
                    useValue: playlistsService,
                },
                {
                    provide: RuntimeCapabilitiesService,
                    useValue: runtime,
                },
                {
                    provide: SettingsStore,
                    useValue: settingsStore,
                },
                {
                    provide: PlaylistContextFacade,
                    useValue: {
                        routeProvider,
                        resolvedPlaylistId,
                    },
                },
            ],
        });

        service = TestBed.inject(PlaylistRefreshActionService);
    });

    afterEach(() => {
        setPerformanceHook(null);
        jest.restoreAllMocks();
        localStorage.clear();
    });

    it('rejects refresh while a shared deletion owns the source', () => {
        const playlist = createPlaylistMeta({
            serverUrl: undefined,
            url: 'https://example.test/list.m3u',
        });
        const release = TestBed.inject(SourceActivityService).begin([
            playlist._id,
        ]);
        expect(service.canRefresh(playlist)).toBe(false);
        service.refresh(playlist);
        expect(playlistRefreshService.refreshPlaylist).not.toHaveBeenCalled();
        release();
        expect(service.canRefresh(playlist)).toBe(true);
    });
    it('treats file-backed M3U playlists as refreshable when the refresh bridge is available', () => {
        runtime.supportsPlaylistRefresh = true;

        expect(
            service.canRefresh(
                createPlaylistMeta({
                    serverUrl: undefined,
                    username: undefined,
                    password: undefined,
                    filePath: '/tmp/local-source.m3u',
                })
            )
        ).toBe(true);
    });

    it('does not expose file-backed M3U refresh without the refresh bridge', () => {
        runtime.supportsPlaylistRefresh = false;

        expect(
            service.canRefresh(
                createPlaylistMeta({
                    serverUrl: undefined,
                    username: undefined,
                    password: undefined,
                    filePath: '/tmp/local-source.m3u',
                })
            )
        ).toBe(false);
    });

    it('treats URL-backed M3U playlists as refreshable without the refresh bridge', () => {
        runtime.supportsPlaylistRefresh = false;

        expect(
            service.canRefresh(
                createPlaylistMeta({
                    serverUrl: undefined,
                    username: undefined,
                    password: undefined,
                    url: 'https://example.com/playlist.m3u',
                })
            )
        ).toBe(true);
    });

    it('uses the browser URL refresh path when the refresh bridge is unavailable', async () => {
        runtime.supportsPlaylistRefresh = false;
        let answer!: () => void;
        dataService.sendIpcEvent.mockReturnValueOnce(
            new Promise<void>((resolve) => {
                answer = resolve;
            })
        );
        const activity = TestBed.inject(SourceActivityService);
        const playlist = createPlaylistMeta({
            _id: 'playlist-url',
            title: 'URL playlist',
            serverUrl: undefined,
            username: undefined,
            password: undefined,
            url: 'https://example.com/playlist.m3u',
            userAgent: 'IPTVnator-Test/1.0',
        });

        service.refresh(playlist);

        expect(dataService.sendIpcEvent).toHaveBeenCalledWith(PLAYLIST_UPDATE, {
            id: 'playlist-url',
            title: 'URL playlist',
            url: 'https://example.com/playlist.m3u',
            userAgent: 'IPTVnator-Test/1.0',
        });
        expect(playlistRefreshService.refreshPlaylist).not.toHaveBeenCalled();
        // Busy, and held for removal and other refreshes, until it answers.
        expect(service.isSourceBusy('playlist-url')).toBe(true);
        expect(activity.isBusy('playlist-url')).toBe(true);

        answer();
        await Promise.resolve();
        await Promise.resolve();
        expect(service.isSourceBusy('playlist-url')).toBe(false);
        expect(activity.isBusy('playlist-url')).toBe(false);
    });

    describe('refreshM3uSource outcome (#1677)', () => {
        const m3u = (overrides: Partial<PlaylistMeta> = {}) =>
            createPlaylistMeta({
                _id: 'm3u-source',
                title: 'M3U source',
                serverUrl: undefined,
                username: undefined,
                password: undefined,
                url: 'https://new.example.com/list.m3u',
                ...overrides,
            });

        it('reports refreshed once the new source is loaded', async () => {
            playlistRefreshService.refreshPlaylist.mockResolvedValue({
                _id: 'm3u-source',
                playlist: { items: [] },
            } as Playlist);

            await expect(service.refreshM3uSource(m3u())).resolves.toBe(
                'refreshed'
            );
        });

        it('offers to look at the channels the refresh added', async () => {
            const success = jest.spyOn(
                TestBed.inject(NotificationService),
                'success'
            );
            playlistRefreshService.refreshPlaylist.mockImplementation(
                async () =>
                    ({
                        _id: 'm3u-source',
                        playlist: { items: [] },
                        channelVisibility: {
                            version: 1,
                            entries: {},
                            rules: [],
                            onlySelected: [],
                            added: { earlier: 1, fresh: Date.now() },
                        },
                    }) as unknown as Playlist
            );

            await service.refreshM3uSource(m3u());

            expect(success).toHaveBeenCalledWith(
                'CHANNEL_VISIBILITY.REFRESHED_WITH_NEW',
                { count: 1 },
                {
                    action: {
                        labelKey: 'CHANNEL_VISIBILITY.SHOW',
                        run: expect.any(Function),
                    },
                }
            );
            success.mock.calls[0][2]?.action?.run();
            expect(router.navigate).toHaveBeenCalledWith(
                ['/workspace', 'sources', 'm3u-source', 'channels'],
                { queryParams: { filter: 'new' } }
            );
        });

        it('reports failed when the new file cannot be read', async () => {
            playlistRefreshService.refreshPlaylist.mockRejectedValue(
                new Error('ENOENT: no such file or directory')
            );

            await expect(
                service.refreshM3uSource(
                    m3u({ url: undefined, filePath: '/tmp/missing.m3u' })
                )
            ).resolves.toBe('failed');
            expect(snackBar.open).toHaveBeenCalledWith(
                'HOME.PLAYLISTS.PLAYLIST_UPDATE_FILE_NOT_FOUND',
                'CLOSE',
                ERROR_TOAST
            );
        });

        it('reports failed when the browser backend cannot load the URL', async () => {
            runtime.supportsPlaylistRefresh = false;
            dataService.sendIpcEvent.mockResolvedValueOnce(false);

            await expect(service.refreshM3uSource(m3u())).resolves.toBe(
                'failed'
            );
        });

        it('reports refreshed when the browser backend loads the URL', async () => {
            runtime.supportsPlaylistRefresh = false;
            dataService.sendIpcEvent.mockResolvedValueOnce(true);

            await expect(service.refreshM3uSource(m3u())).resolves.toBe(
                'refreshed'
            );
        });

        it('reports failed when the browser backend call rejects', async () => {
            runtime.supportsPlaylistRefresh = false;
            dataService.sendIpcEvent.mockRejectedValueOnce(
                new Error('Synthetic backend failure')
            );
            jest.spyOn(console, 'error').mockImplementation(() => undefined);

            await expect(service.refreshM3uSource(m3u())).resolves.toBe(
                'failed'
            );
            expect(snackBar.open).toHaveBeenCalledWith(
                'HOME.PLAYLISTS.PLAYLIST_UPDATE_ERROR',
                'CLOSE',
                ERROR_TOAST
            );
            expect(service.isSourceBusy('m3u-source')).toBe(false);
        });

        it('reports skipped when there is nothing to refresh from', async () => {
            runtime.supportsPlaylistRefresh = false;

            await expect(
                service.refreshM3uSource(
                    m3u({ url: undefined, filePath: '/tmp/local.m3u' })
                )
            ).resolves.toBe('skipped');
            expect(dataService.sendIpcEvent).not.toHaveBeenCalled();
        });

        it('reports skipped while another refresh runs', async () => {
            service.isRefreshing.set(true);

            await expect(service.refreshM3uSource(m3u())).resolves.toBe(
                'skipped'
            );
            expect(
                playlistRefreshService.refreshPlaylist
            ).not.toHaveBeenCalled();
        });
    });

    it('tracks a header M3U refresh by source until the operation settles', async () => {
        const playlist = createPlaylistMeta({
            _id: 'busy',
            serverUrl: undefined,
            username: undefined,
            password: undefined,
            url: 'https://source.test/list',
        });
        let resolve!: (value: Playlist) => void;
        playlistRefreshService.refreshPlaylist.mockReturnValue(
            new Promise((r) => {
                resolve = r;
            })
        );
        const activity = TestBed.inject(SourceActivityService);
        service.refresh(playlist);
        expect(service.isSourceBusy('busy')).toBe(true);
        expect(service.isSourceBusy('other')).toBe(false);
        // One refresh at a time: no other source is offered meanwhile.
        const other = createPlaylistMeta({
            _id: 'other',
            serverUrl: undefined,
            username: undefined,
            password: undefined,
            url: 'https://source.test/other',
        });
        expect(service.canRefresh(other)).toBe(false);
        // The Sources page and the removal guard see it too.
        expect(activity.isBusy('busy')).toBe(true);
        resolve({ _id: 'busy', playlist: { items: [] } } as Playlist);
        await Promise.resolve();
        await Promise.resolve();
        expect(service.isSourceBusy('busy')).toBe(false);
        expect(activity.isBusy('busy')).toBe(false);
        expect(service.canRefresh(other)).toBe(true);
    });

    it('passes trusted TLS hosts to URL-backed M3U refreshes', async () => {
        const playlist = createPlaylistMeta({
            _id: 'playlist-url',
            title: 'URL playlist',
            serverUrl: undefined,
            username: undefined,
            password: undefined,
            url: 'https://playlist.local/list.m3u',
            userAgent: 'IPTVnator-Test/1.0',
        });
        playlistRefreshService.refreshPlaylist.mockResolvedValue({
            _id: playlist._id,
            playlist: { items: [] },
        } as Playlist);

        service.refresh(playlist);
        await Promise.resolve();

        expect(playlistRefreshService.refreshPlaylist).toHaveBeenCalledWith(
            expect.objectContaining({
                url: 'https://playlist.local/list.m3u',
                userAgent: 'IPTVnator-Test/1.0',
                trustedInsecureTlsHosts: ['playlist.local'],
            })
        );
    });

    it('clears active M3U loading before showing a trust-host prompt', async () => {
        routeProvider.set('playlists');
        resolvedPlaylistId.set('playlist-url');
        const playlist = createPlaylistMeta({
            _id: 'playlist-url',
            title: 'URL playlist',
            serverUrl: undefined,
            username: undefined,
            password: undefined,
            url: 'https://playlist.local/list.m3u',
        });
        playlistRefreshService.refreshPlaylist.mockRejectedValue(
            new Error(
                `Error invoking remote method 'PLAYLIST_REFRESH': Error: ${SECURITY_ERROR_PREFIX}${JSON.stringify(
                    {
                        code: ELECTRON_BRIDGE_SECURITY_ERROR_CODES.InvalidTlsCertificate,
                        host: 'playlist.local',
                        message:
                            'Certificate for this playlist host is invalid.',
                    }
                )}`
            )
        );

        const error = jest.spyOn(TestBed.inject(NotificationService), 'error');

        service.refresh(playlist);
        await Promise.resolve();
        await Promise.resolve();

        expect(error).toHaveBeenCalledWith(
            'HOME.URL_UPLOAD.ERROR_INVALID_TLS',
            undefined,
            {
                action: {
                    labelKey: 'HOME.URL_UPLOAD.TRUST_TLS_HOST',
                    run: expect.any(Function),
                },
            }
        );
        expect(store.dispatch).toHaveBeenCalledWith(
            ChannelActions.setChannelsLoading({ loading: true })
        );
        expect(store.dispatch).toHaveBeenCalledWith(
            ChannelActions.setChannelsLoading({ loading: false })
        );
    });

    it('treats Xtream playlists as refreshable only when the SQLite data source is available', () => {
        runtime.supportsXtreamSqliteDataSource = true;

        expect(service.canRefresh(createPlaylistMeta())).toBe(true);

        runtime.supportsXtreamSqliteDataSource = false;

        expect(service.canRefresh(createPlaylistMeta())).toBe(false);
    });

    it('stores Xtream restore data before updating playlist meta and navigating', async () => {
        const item = createPlaylistMeta();
        const executionOrder: string[] = [];
        const performanceEvents: RendererPerformancePhaseEvent[] = [];
        setPerformanceHook((event) => {
            performanceEvents.push(event);
            executionOrder.push(event.boundary);
        });
        let confirmPromise: Promise<void> | undefined;
        const dateNowSpy = jest
            .spyOn(Date, 'now')
            .mockReturnValue(1712217600000);
        const originalSetItem = Storage.prototype.setItem;
        const setItemSpy = jest
            .spyOn(Storage.prototype, 'setItem')
            .mockImplementation(function (
                this: Storage,
                key: string,
                value: string
            ) {
                executionOrder.push(
                    key.startsWith('xtream-catalog-restore-')
                        ? 'parkCatalogState'
                        : 'setItem'
                );
                return originalSetItem.call(this, key, value);
            });

        store.dispatch.mockImplementation((action: unknown) => {
            executionOrder.push('dispatch');
            return action;
        });
        router.navigate.mockImplementation((commands: unknown[]) => {
            executionOrder.push('navigate');
            return Promise.resolve(Boolean(commands));
        });
        dialogService.openConfirmDialog.mockImplementation(
            ({ onConfirm }: { onConfirm?: () => Promise<void> }) => {
                confirmPromise = onConfirm?.();
            }
        );

        service.refresh(item);
        await confirmPromise;

        expect(dialogService.openConfirmDialog).toHaveBeenCalledWith(
            expect.objectContaining({
                width: '400px',
            })
        );
        expect(setItemSpy).toHaveBeenCalledWith(
            `xtream-restore-${item._id}`,
            expect.any(String)
        );
        const persistedRestoreState = JSON.parse(
            setItemSpy.mock.calls.find(
                ([key]) => key === `xtream-restore-${item._id}`
            )?.[1] ?? 'null'
        );
        const parkedState = JSON.parse(
            localStorage.getItem(`xtream-catalog-restore-${item._id}`) ?? 'null'
        );
        expect(parkedState).toEqual({
            version: 1,
            generation: null,
            revision: expect.any(String),
            catalogSnapshot: {
                key: `xtream-catalog-restore-${item._id}`,
                generation: null,
            },
            hiddenCategories: [{ xtreamId: 404, categoryType: 'live' }],
            recentlyViewed: [],
            favorites: [],
            playbackPositions: [],
        });
        expect(persistedRestoreState).toEqual({
            hiddenCategories: [{ xtreamId: 404, categoryType: 'live' }],
            favorites: [],
            recentlyViewed: [],
            playbackPositions: [],
            preservePlaybackPositions: true,
            catalogSnapshot: {
                key: `xtream-catalog-restore-${item._id}`,
                generation: parkedState.generation,
            },
        });
        expect(store.dispatch).toHaveBeenCalledWith(
            PlaylistActions.updatePlaylistMeta({
                playlist: { ...item, updateDate: 1712217600000 },
            })
        );
        expect(router.navigate).toHaveBeenCalledWith([
            '/workspace',
            'xtreams',
            item._id,
            'vod',
        ]);
        expect(executionOrder).toEqual([
            'parkCatalogState',
            'setItem',
            'start',
            'dispatch',
            'end',
            'navigate',
        ]);
        expect(
            performanceEvents.map(({ boundary, metadata, outcome, phase }) => ({
                boundary,
                items: metadata?.items,
                outcome,
                phase,
            }))
        ).toEqual([
            {
                boundary: 'start',
                items: 1,
                outcome: undefined,
                phase: 'store.xtream-refresh-meta',
            },
            {
                boundary: 'end',
                items: 1,
                outcome: 'success',
                phase: 'store.xtream-refresh-meta',
            },
        ]);

        setItemSpy.mockRestore();
        dateNowSpy.mockRestore();
    });

    it('sets refresh-preparation state immediately after Xtream refresh confirmation', async () => {
        const item = createPlaylistMeta();
        const refresh = createDeferred<{
            success: boolean;
            favorites: [];
            recentlyViewed: [];
            hiddenCategories: [];
        }>();
        let confirmPromise: Promise<void> | undefined;

        databaseService.deleteXtreamPlaylistContent.mockReturnValue(
            refresh.promise
        );
        dialogService.openConfirmDialog.mockImplementation(
            ({ onConfirm }: { onConfirm?: () => Promise<void> }) => {
                confirmPromise = onConfirm?.();
            }
        );

        service.refresh(item);

        expect(service.refreshPreparation()).toEqual({
            playlistId: item._id,
            operationId: 'xtream-refresh-op',
            phase: 'collecting-user-data',
        });

        refresh.resolve({
            success: true,
            favorites: [],
            recentlyViewed: [],
            hiddenCategories: [],
        });
        await confirmPromise;

        expect(service.refreshPreparation()).toBeNull();
    });

    it('shows download and save phases of an in-place Xtream refresh', async () => {
        localStorage.removeItem('iptvnator.xtreamRefreshInPlace');
        const item = createPlaylistMeta({ _id: 'playlist-in-place' });
        const download = createDeferred<void>();
        const started = createDeferred<void>();
        inPlaceRefresh.refresh.mockImplementation(() => {
            started.resolve();
            return download.promise;
        });
        let confirmPromise: Promise<void> | undefined;
        dialogService.openConfirmDialog.mockImplementation(
            ({ onConfirm }: { onConfirm?: () => Promise<void> }) => {
                confirmPromise = onConfirm?.();
            }
        );

        service.refresh(item);
        await started.promise;
        inPlaceRefresh.progress.set({
            playlistId: item._id,
            type: 'live',
            phase: 'saving-content',
            current: 1,
            total: 4,
        });
        TestBed.tick();

        expect(service.refreshPreparation()).toEqual(
            expect.objectContaining({
                playlistId: item._id,
                phase: 'saving-content',
                current: 1,
                total: 4,
            })
        );
        expect(
            databaseService.deleteXtreamPlaylistContent
        ).not.toHaveBeenCalled();

        download.resolve();
        await confirmPromise;
        expect(service.isRefreshing()).toBe(false);
    });

    it('updates refresh-preparation phase and progress from worker events', async () => {
        const item = createPlaylistMeta();
        const refresh = createDeferred<{
            success: boolean;
            favorites: [];
            recentlyViewed: [];
            hiddenCategories: [];
        }>();
        let confirmPromise: Promise<void> | undefined;
        // The service awaits its internal paint delay (rAF + setTimeout)
        // before it calls deleteXtreamPlaylistContent, so a fixed sleep here
        // races against real timers under parallel jest load. The mock fires
        // onEvent synchronously and the service applies it to the signal
        // synchronously, so resolving this deferred inside the mock is a
        // deterministic "worker event has been applied" signal.
        const workerEventDelivered = createDeferred<void>();

        databaseService.deleteXtreamPlaylistContent.mockImplementation(
            (
                _playlistId: string,
                options?: {
                    operationId?: string;
                    onEvent?: (event: DbOperationEvent) => void;
                }
            ) => {
                options?.onEvent?.({
                    operation: 'delete-xtream-content',
                    operationId: 'xtream-refresh-op',
                    status: 'progress',
                    phase: 'deleting-content',
                    current: 50,
                    total: 100,
                });
                workerEventDelivered.resolve();

                return refresh.promise;
            }
        );
        dialogService.openConfirmDialog.mockImplementation(
            ({ onConfirm }: { onConfirm?: () => Promise<void> }) => {
                confirmPromise = onConfirm?.();
            }
        );

        service.refresh(item);
        await workerEventDelivered.promise;

        expect(service.refreshPreparation()).toEqual({
            playlistId: item._id,
            operationId: 'xtream-refresh-op',
            phase: 'deleting-content',
            current: 50,
            total: 100,
        });

        refresh.resolve({
            success: true,
            favorites: [],
            recentlyViewed: [],
            hiddenCategories: [],
        });
        await confirmPromise;
    });

    it.each([
        ['abort', createAbortError()],
        ['error', new Error('Refresh failed')],
    ])(
        'clears refresh-preparation state after Xtream refresh %s',
        async (_caseName, error) => {
            const item = createPlaylistMeta();
            const consoleErrorSpy = jest
                .spyOn(console, 'error')
                .mockImplementation();
            const refresh = createDeferred<{
                success: boolean;
                favorites: [];
                recentlyViewed: [];
                hiddenCategories: [];
            }>();
            let confirmPromise: Promise<void> | undefined;

            databaseService.deleteXtreamPlaylistContent.mockReturnValue(
                refresh.promise
            );
            dialogService.openConfirmDialog.mockImplementation(
                ({ onConfirm }: { onConfirm?: () => Promise<void> }) => {
                    confirmPromise = onConfirm?.();
                }
            );

            try {
                service.refresh(item);
                expect(service.refreshPreparation()).not.toBeNull();

                refresh.reject(error);
                await confirmPromise;

                expect(service.refreshPreparation()).toBeNull();
            } finally {
                consoleErrorSpy.mockRestore();
            }
        }
    );

    it('marks the active M3U route as loading before refreshing and clears loading after the update action', async () => {
        const item = createPlaylistMeta({
            _id: 'playlist-1',
            filePath: '/tmp/playlist.m3u',
            serverUrl: undefined,
            url: 'https://example.com/playlist.m3u',
        });
        const refreshedPlaylist = {
            _id: item._id,
            playlist: {
                items: [],
            },
        } as Playlist;
        routeProvider.set('playlists');
        resolvedPlaylistId.set(item._id);
        playlistRefreshService.refreshPlaylist.mockResolvedValue(
            refreshedPlaylist
        );

        const saved = { ...refreshedPlaylist, title: 'Saved row' };
        playlistsService.updatePlaylist.mockReturnValueOnce(of(saved));

        await service.refreshM3uSource(item);

        expect(store.dispatch).toHaveBeenNthCalledWith(
            1,
            ChannelActions.setChannelsLoading({ loading: true })
        );
        // The saved row is published once the write has finished.
        expect(playlistsService.updatePlaylist).toHaveBeenCalledWith(
            item._id,
            refreshedPlaylist,
            'playlist-refresh-op'
        );
        expect(store.dispatch).toHaveBeenNthCalledWith(
            2,
            PlaylistActions.updatePlaylist({
                playlist: saved,
                playlistId: item._id,
                refreshEpg: true,
                operationId: 'playlist-refresh-op',
                persist: false,
            })
        );
    });

    it('reports a failed write of the refreshed channels without publishing them', async () => {
        const item = createPlaylistMeta({
            _id: 'playlist-1',
            serverUrl: undefined,
            url: 'https://example.com/playlist.m3u',
        });
        playlistRefreshService.refreshPlaylist.mockResolvedValue({
            _id: item._id,
            playlist: { items: [] },
        } as Playlist);
        playlistsService.updatePlaylist.mockReturnValueOnce(
            throwError(() => new Error('Synthetic write failure'))
        );
        jest.spyOn(console, 'error').mockImplementation(() => undefined);

        await expect(service.refreshM3uSource(item)).resolves.toBe('failed');

        expect(store.dispatch).not.toHaveBeenCalledWith(
            expect.objectContaining({
                type: PlaylistActions.updatePlaylist.type,
            })
        );
        expect(snackBar.open).toHaveBeenCalledWith(
            'HOME.PLAYLISTS.PLAYLIST_UPDATE_ERROR',
            'CLOSE',
            ERROR_TOAST
        );
    });

    it('clears the connectivity guard before deleting the cached Xtream catalog', async () => {
        // This refresh deletes the catalog and then forces a route bootstrap
        // whose status request an open guard would fast-fail — leaving the user
        // with no catalog at all until the cooldown expires.
        const item = {
            _id: 'xtream-guard',
            title: 'Guarded Xtream',
            serverUrl: 'http://panel.example:8080',
            username: 'user',
            password: 'secret',
            macAddress: undefined,
            portalUrl: undefined,
        } as unknown as PlaylistMeta;
        let confirmPromise: Promise<void> | undefined;
        const order: string[] = [];
        dataService.sendIpcEvent.mockImplementation((event: string) => {
            order.push(`ipc:${event}`);
            return Promise.resolve({ success: true });
        });
        databaseService.deleteXtreamPlaylistContent.mockImplementation(() => {
            order.push('deleteXtreamPlaylistContent');
            return Promise.resolve({
                hiddenCategories: [],
                favorites: [],
                recentlyViewed: [],
                sourcePins: [],
            });
        });
        dialogService.openConfirmDialog.mockImplementation(
            ({ onConfirm }: { onConfirm?: () => Promise<void> }) => {
                confirmPromise = onConfirm?.();
            }
        );

        service.refresh(item);
        await confirmPromise;

        expect(order[0]).toBe(`ipc:${CONNECTIVITY_GUARD_RESET}`);
        expect(order).toContain('deleteXtreamPlaylistContent');
        expect(dataService.sendIpcEvent).toHaveBeenCalledWith(
            CONNECTIVITY_GUARD_RESET,
            { url: item.serverUrl }
        );
    });
});
