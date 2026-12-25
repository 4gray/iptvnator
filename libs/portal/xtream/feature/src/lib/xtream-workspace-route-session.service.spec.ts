import { Location } from '@angular/common';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { NavigationEnd, NavigationStart, Router } from '@angular/router';
import { Subject } from 'rxjs';
import { PlaylistContextFacade } from '@iptvnator/playlist/shared/util';
import {
    PortalStatusType,
    XtreamContentInitBlockReason,
    XtreamPlaylistData,
} from '@iptvnator/portal/xtream/data-access';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access/store';
import { SourceActivityService } from '@iptvnator/services';
import { XtreamStartupRefreshService } from '@iptvnator/services/xtream-startup-refresh';
import { PlaylistMeta } from '@iptvnator/shared/interfaces';
import { XTREAM_CACHED_FIRST_KILL_SWITCH_KEY } from './xtream-route-sections';
import { XtreamWorkspaceRouteSession } from './xtream-workspace-route-session.service';

const PLAYLIST_ID = 'playlist-1';
const NEXT_PLAYLIST_ID = 'playlist-2';
const ACTIVE_PLAYLIST: PlaylistMeta = {
    _id: PLAYLIST_ID,
    filename: 'xtream.m3u',
    password: 'secret',
    serverUrl: 'http://localhost:3211',
    title: 'Test Xtream',
    username: 'user1',
} as PlaylistMeta;
const UPDATED_ACTIVE_PLAYLIST: PlaylistMeta = {
    ...ACTIVE_PLAYLIST,
    serverUrl: 'http://localhost:65530',
} as PlaylistMeta;

const XTREAM_PLAYLIST: XtreamPlaylistData = {
    id: PLAYLIST_ID,
    name: 'Test Xtream',
    title: 'Test Xtream',
    serverUrl: 'http://localhost:3211',
    username: 'user1',
    password: 'secret',
    type: 'xtream',
};
const XTREAM_PLAYLIST_WITH_NULL_OPTIONALS = {
    ...XTREAM_PLAYLIST,
    origin: null,
    referrer: null,
    userAgent: null,
} as unknown as XtreamPlaylistData;
type CachedScope = 'live' | 'vod' | 'series' | 'search' | 'recently-added';

async function flushEffects(): Promise<void> {
    for (let index = 0; index < 6; index += 1) {
        await Promise.resolve();
    }
}

function getXtreamSectionFromUrl(url: string): string | null {
    const match = url.match(/^\/workspace\/xtreams\/[^/]+\/([^/?]+)(?:[/?]|$)/);

    return match?.[1] ?? null;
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

describe('XtreamWorkspaceRouteSession', () => {
    const routerEvents = new Subject<NavigationEnd | NavigationStart>();
    const routeProvider = signal<'xtreams' | null>('xtreams');
    const routePlaylistId = signal<string | null>(PLAYLIST_ID);
    const activePlaylist = signal<PlaylistMeta | null>(ACTIVE_PLAYLIST);
    const currentPlaylist = signal<XtreamPlaylistData | null>(XTREAM_PLAYLIST);
    const playlistId = signal<string | null>(PLAYLIST_ID);
    const portalStatus = signal<PortalStatusType>('active');
    const selectedContentType = signal<'live' | 'vod' | 'series'>('vod');
    const selectedCategoryId = signal<number | null>(null);
    const isContentInitialized = signal(false);
    const contentLoadStateByType = signal<
        Record<
            'live' | 'vod' | 'series',
            'idle' | 'loading' | 'ready' | 'error'
        >
    >({
        live: 'idle',
        vod: 'idle',
        series: 'idle',
    });
    const contentInitBlockReason = signal<XtreamContentInitBlockReason | null>(
        null
    );
    const liveCategories = signal([{ id: 11, xtream_id: 7 }]);
    const matchesUpdate = jest.fn();
    const wasLiveCategoryRemoved = jest.fn();
    const liveStreams = signal([
        { id: 101, xtream_id: 42, category_id: 11, type: 'live' },
    ]);
    const selectedItem = signal<ReturnType<typeof liveStreams>[number] | null>(
        null
    );
    let hasUsableOfflineCache = false;

    const playlistContext = {
        routeProvider,
        routePlaylistId,
        activePlaylist,
        syncFromUrl: jest.fn(),
    };

    const xtreamStore = {
        currentPlaylist,
        playlistId,
        portalStatus,
        resetStore: jest.fn((nextPlaylistId?: string) => {
            playlistId.set(nextPlaylistId ?? null);
            currentPlaylist.set(null);
            selectedContentType.set('vod');
            isContentInitialized.set(false);
            contentLoadStateByType.set({
                live: 'idle',
                vod: 'idle',
                series: 'idle',
            });
        }),
        setCurrentPlaylist: jest.fn((playlist: XtreamPlaylistData | null) => {
            currentPlaylist.set(playlist);
        }),
        reconcilePendingRestoreBlock: jest.fn().mockReturnValue(false),
        fetchXtreamPlaylist: jest.fn().mockResolvedValue(undefined),
        checkPortalStatus: jest.fn(),
        hasUsableOfflineCache: jest.fn().mockImplementation(async () => {
            return hasUsableOfflineCache;
        }),
        isCachedContentScopeReady: jest.fn(
            (scope?: CachedScope | null): boolean => {
                const loadStates = contentLoadStateByType();
                if (scope === 'live' || scope === 'vod' || scope === 'series') {
                    return loadStates[scope] === 'ready';
                }

                return (
                    loadStates.live === 'ready' &&
                    loadStates.vod === 'ready' &&
                    loadStates.series === 'ready'
                );
            }
        ),
        isContentInitialized,
        selectedCategoryId,
        contentLoadStateByType,
        contentInitBlockReason,
        liveCategories,
        liveStreams,
        selectedContentType,
        selectedItem,
        setSelectedItem: jest.fn((item: ReturnType<typeof selectedItem>) =>
            selectedItem.set(item)
        ),
        reloadLiveCatalog: jest.fn(async () => {
            liveCategories.set([{ id: 11, xtream_id: 7 }]);
            liveStreams.set([
                { id: 202, xtream_id: 42, category_id: 11, type: 'live' },
            ]);
            return true;
        }),
        refreshSearchResults: jest.fn().mockResolvedValue(undefined),
        // Models a cold cache: every read is remote, so a start made ahead
        // of the account check reads nothing unless the answer is "active".
        initializeContent: jest
            .fn()
            .mockImplementation(
                async (_type?: string, accountActive?: Promise<boolean>) => {
                    if (accountActive && !(await accountActive)) return;
                    isContentInitialized.set(true);
                    contentLoadStateByType.set({
                        live: 'ready',
                        vod: 'ready',
                        series: 'ready',
                    });
                }
            ),
        hydrateCachedContent: jest
            .fn()
            .mockImplementation(async (scope?: CachedScope | null) => {
                isContentInitialized.set(true);
                contentInitBlockReason.set(null);
                if (scope === 'live' || scope === 'vod' || scope === 'series') {
                    contentLoadStateByType.update((state) => ({
                        ...state,
                        [scope]: 'ready',
                    }));
                } else {
                    contentLoadStateByType.set({
                        live: 'ready',
                        vod: 'ready',
                        series: 'ready',
                    });
                }
            }),
        prepareContentLoading: jest.fn((scope?: CachedScope | null) => {
            isContentInitialized.set(false);
            if (scope === 'live' || scope === 'vod' || scope === 'series') {
                contentLoadStateByType.update((state) => ({
                    ...state,
                    [scope]: 'loading',
                }));
            } else {
                contentLoadStateByType.set({
                    live: 'loading',
                    vod: 'loading',
                    series: 'loading',
                });
            }
        }),
        setSelectedContentType: jest.fn((type: 'live' | 'vod' | 'series') => {
            selectedContentType.set(type);
        }),
        setSelectedCategory: jest.fn((categoryId: number | null) => {
            selectedCategoryId.set(categoryId);
        }),
        setContentInitBlockReason: jest.fn(
            (reason: XtreamContentInitBlockReason | null) => {
                contentInitBlockReason.set(reason);
            }
        ),
    };

    const router = {
        url: `/workspace/xtreams/${PLAYLIST_ID}/vod`,
        events: routerEvents.asObservable(),
        currentNavigation: jest.fn(),
        navigateByUrl: jest.fn(),
    };
    const location = { getState: jest.fn() };

    beforeEach(async () => {
        router.url = `/workspace/xtreams/${PLAYLIST_ID}/vod`;
        router.currentNavigation.mockReset().mockReturnValue(null);
        router.navigateByUrl
            .mockReset()
            .mockImplementation(async (url: string) => {
                router.url = url;
                routerEvents.next(new NavigationEnd(2, url, url));
                return true;
            });
        location.getState.mockReset().mockReturnValue({});
        routeProvider.set('xtreams');
        routePlaylistId.set(PLAYLIST_ID);
        activePlaylist.set(ACTIVE_PLAYLIST);
        currentPlaylist.set(null);
        playlistId.set(null);
        portalStatus.set('active');
        selectedContentType.set('vod');
        selectedCategoryId.set(null);
        isContentInitialized.set(false);
        contentLoadStateByType.set({
            live: 'idle',
            vod: 'idle',
            series: 'idle',
        });
        contentInitBlockReason.set(null);
        liveCategories.set([{ id: 11, xtream_id: 7 }]);
        matchesUpdate.mockReset().mockReturnValue(false);
        wasLiveCategoryRemoved.mockReset().mockReturnValue(false);
        liveStreams.set([
            { id: 101, xtream_id: 42, category_id: 11, type: 'live' },
        ]);
        selectedItem.set(null);
        xtreamStore.setSelectedItem.mockClear();
        xtreamStore.reloadLiveCatalog.mockClear();
        xtreamStore.refreshSearchResults.mockClear();
        hasUsableOfflineCache = false;

        playlistContext.syncFromUrl.mockImplementation((url: string) => ({
            inWorkspace: true,
            provider: 'xtreams',
            playlistId: PLAYLIST_ID,
            section: getXtreamSectionFromUrl(url) as
                | 'favorites'
                | 'live'
                | 'recently-added'
                | 'search'
                | 'series'
                | 'vod'
                | null,
        }));

        xtreamStore.resetStore.mockClear();
        xtreamStore.setCurrentPlaylist.mockClear();
        xtreamStore.reconcilePendingRestoreBlock.mockClear();
        xtreamStore.fetchXtreamPlaylist.mockClear();
        xtreamStore.checkPortalStatus.mockReset();
        xtreamStore.hasUsableOfflineCache.mockClear();
        xtreamStore.isCachedContentScopeReady.mockClear();
        xtreamStore.initializeContent.mockClear();
        xtreamStore.hydrateCachedContent.mockClear();
        xtreamStore.prepareContentLoading.mockClear();
        xtreamStore.setSelectedContentType.mockClear();
        xtreamStore.setSelectedCategory.mockClear();
        xtreamStore.setContentInitBlockReason.mockClear();

        await TestBed.configureTestingModule({
            providers: [
                XtreamWorkspaceRouteSession,
                {
                    provide: XtreamStartupRefreshService,
                    useValue: { matchesUpdate, wasLiveCategoryRemoved },
                },
                {
                    provide: PlaylistContextFacade,
                    useValue: playlistContext,
                },
                {
                    provide: Router,
                    useValue: router,
                },
                { provide: Location, useValue: location },
                {
                    provide: XtreamStore,
                    useValue: xtreamStore,
                },
            ],
        });
    });

    it('initializes content for active import-driven routes', async () => {
        xtreamStore.checkPortalStatus.mockImplementation(async () => {
            portalStatus.set('active');
            return 'active';
        });

        TestBed.inject(XtreamWorkspaceRouteSession);
        await flushEffects();

        expect(xtreamStore.checkPortalStatus).toHaveBeenCalled();
        expect(xtreamStore.setContentInitBlockReason).toHaveBeenCalledWith(
            null
        );
        expect(xtreamStore.setSelectedContentType).toHaveBeenCalledWith('vod');
        expect(xtreamStore.prepareContentLoading).toHaveBeenCalledWith('vod');
        expect(xtreamStore.initializeContent).toHaveBeenCalled();
    });

    it.each([11, null])(
        'keeps the retained category URL and redirects a removed category (selection %s)',
        async (newId) => {
            const live = `/workspace/xtreams/${PLAYLIST_ID}/live`;
            const suffix = '?q=News%20Live&filter=a&filter=b#channels';
            const historyState = { openXtreamLiveItemId: 42 };
            location.getState.mockReturnValue(historyState);
            router.url = `${live}/11${suffix}`;
            playlistId.set(PLAYLIST_ID);
            currentPlaylist.set(XTREAM_PLAYLIST);
            xtreamStore.checkPortalStatus.mockResolvedValue('active');
            isContentInitialized.set(true);
            contentLoadStateByType.set({
                live: 'ready',
                vod: 'idle',
                series: 'idle',
            });
            TestBed.inject(XtreamWorkspaceRouteSession);
            await flushEffects();
            expect(selectedCategoryId()).toBe(11);
            expect(contentLoadStateByType().live).toBe('ready');

            if (newId === null) {
                xtreamStore.reloadLiveCatalog.mockImplementationOnce(
                    async () => {
                        liveCategories.set([]);
                        liveStreams.set([]);
                        return true;
                    }
                );
            }
            selectedItem.set(liveStreams()[0]);
            matchesUpdate.mockReturnValue(true);
            wasLiveCategoryRemoved.mockImplementation(
                (_playlistId: string, _updateDate: number, id: number) =>
                    id === 11 && newId === null
            );
            activePlaylist.set({ ...ACTIVE_PLAYLIST, updateDate: 42 });
            TestBed.flushEffects();
            await new Promise<void>((resolve) => setTimeout(resolve, 0));

            expect(matchesUpdate).toHaveBeenCalledWith(PLAYLIST_ID, 42);
            expect(xtreamStore.resetStore).not.toHaveBeenCalled();
            expect(contentLoadStateByType().live).toBe('ready');
            expect(xtreamStore.reloadLiveCatalog).toHaveBeenCalledWith(
                PLAYLIST_ID
            );
            expect(xtreamStore.refreshSearchResults).toHaveBeenCalled();
            expect(currentPlaylist()?.updateDate).toBe(42);
            expect(selectedCategoryId()).toBe(newId);
            if (newId !== null) {
                expect(selectedItem()).toEqual({
                    id: 202,
                    xtream_id: 42,
                    category_id: 11,
                    type: 'live',
                });
            }
            const replacedUrl = `${live}${newId === null ? '' : `/${newId}`}${suffix}`;
            expect(router.navigateByUrl).toHaveBeenCalledTimes(
                newId === null ? 1 : 0
            );
            if (newId === null) {
                expect(router.navigateByUrl).toHaveBeenCalledWith(replacedUrl, {
                    replaceUrl: true,
                    state: historyState,
                });
            }

            const away = `/workspace/xtreams/${PLAYLIST_ID}/vod`;
            router.url = away;
            routerEvents.next(new NavigationEnd(3, away, away));
            await flushEffects();
            const oldHistoryUrl = `${live}/11${suffix}`;
            router.url = oldHistoryUrl;
            routerEvents.next(
                new NavigationEnd(4, oldHistoryUrl, oldHistoryUrl)
            );
            await new Promise<void>((resolve) => setTimeout(resolve, 0));
            expect(router.url).toBe(replacedUrl);
            expect(selectedCategoryId()).toBe(newId);
            expect(xtreamStore.reloadLiveCatalog).toHaveBeenCalledTimes(1);
        }
    );

    it('rereads cached live rows and search after a failed replacement even with the same refresh date', async () => {
        router.url = `/workspace/xtreams/${PLAYLIST_ID}/live/11`;
        playlistId.set(PLAYLIST_ID);
        currentPlaylist.set(XTREAM_PLAYLIST);
        xtreamStore.checkPortalStatus.mockResolvedValue('active');
        isContentInitialized.set(true);
        contentLoadStateByType.set({
            live: 'ready',
            vod: 'idle',
            series: 'idle',
        });
        TestBed.inject(XtreamWorkspaceRouteSession);
        await flushEffects();
        expect(selectedCategoryId()).toBe(11);

        const activity = TestBed.inject(SourceActivityService);
        activity.notifyLiveCatalogReplacement('unrelated', true);
        activity.notifyLiveCatalogReplacement(PLAYLIST_ID);
        expect(xtreamStore.reloadLiveCatalog).not.toHaveBeenCalled();

        xtreamStore.reloadLiveCatalog.mockImplementationOnce(async () => {
            liveCategories.set([]);
            liveStreams.set([]);
            return true;
        });
        activity.notifyLiveCatalogReplacement(PLAYLIST_ID, true);
        await flushEffects();

        expect(liveStreams()).toEqual([]);
        expect(selectedCategoryId()).toBeNull();
        expect(xtreamStore.refreshSearchResults).toHaveBeenCalledTimes(1);
        expect(currentPlaylist()).toEqual(XTREAM_PLAYLIST);
        expect(xtreamStore.initializeContent).not.toHaveBeenCalled();
    });

    it('redirects a removed category on return when refresh completes during navigation', async () => {
        const live = `/workspace/xtreams/${PLAYLIST_ID}/live`;
        const oldUrl = `${live}/11?q=Sample`;
        const away = `/workspace/xtreams/${PLAYLIST_ID}/vod`;
        router.url = oldUrl;
        playlistId.set(PLAYLIST_ID);
        currentPlaylist.set(XTREAM_PLAYLIST);
        isContentInitialized.set(true);
        contentLoadStateByType.set({
            live: 'ready',
            vod: 'ready',
            series: 'idle',
        });
        TestBed.inject(XtreamWorkspaceRouteSession);
        await flushEffects();

        router.currentNavigation.mockReturnValue({ id: 3 });
        matchesUpdate.mockReturnValue(true);
        wasLiveCategoryRemoved.mockImplementation(
            (_playlistId: string, _updateDate: number, id: number) => id === 11
        );
        activePlaylist.set({ ...ACTIVE_PLAYLIST, updateDate: 42 });
        TestBed.flushEffects();
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
        expect(router.navigateByUrl).not.toHaveBeenCalled();
        expect(currentPlaylist()?.updateDate).toBe(42);

        router.currentNavigation.mockReturnValue(null);
        router.url = away;
        routerEvents.next(new NavigationEnd(3, away, away));
        await flushEffects();
        router.url = oldUrl;
        routerEvents.next(new NavigationEnd(4, oldUrl, oldUrl));
        await new Promise<void>((resolve) => setTimeout(resolve, 0));

        expect(router.url).toBe(`${live}?q=Sample`);
        expect(selectedCategoryId()).toBeNull();
        expect(xtreamStore.reloadLiveCatalog).toHaveBeenCalledTimes(1);
    });

    it('holds the routed source busy until the import it awaits settles', async () => {
        xtreamStore.checkPortalStatus.mockImplementation(async () => {
            portalStatus.set('active');
            return 'active';
        });
        const importDone = createDeferred<void>();
        xtreamStore.initializeContent.mockImplementationOnce(
            () => importDone.promise
        );
        const activity = TestBed.inject(SourceActivityService);

        TestBed.inject(XtreamWorkspaceRouteSession);
        // Taken at once, before any await: a refresh's own hold ends when
        // its navigation does, and nothing may find the source idle then.
        expect(activity.isBusy(PLAYLIST_ID)).toBe(true);
        await flushEffects();
        expect(xtreamStore.initializeContent).toHaveBeenCalled();
        expect(activity.isBusy(PLAYLIST_ID)).toBe(true);

        importDone.resolve();
        await flushEffects();
        expect(activity.isBusy(PLAYLIST_ID)).toBe(false);
    });

    it('applies a section navigation made while the import is still awaited', async () => {
        xtreamStore.checkPortalStatus.mockResolvedValue('active');
        portalStatus.set('active');
        xtreamStore.initializeContent.mockReturnValueOnce(
            createDeferred<void>().promise
        );
        TestBed.inject(XtreamWorkspaceRouteSession);
        await flushEffects();
        expect(xtreamStore.initializeContent).toHaveBeenCalledTimes(1);

        router.url = `/workspace/xtreams/${PLAYLIST_ID}/live/7`;
        routerEvents.next(new NavigationEnd(1, router.url, router.url));

        // The shell uncovers Live once its type is saved, long before the
        // awaited import returns, so the store must already point at it.
        expect(selectedContentType()).toBe('live');
        expect(selectedCategoryId()).toBe(7);
    });

    it('applies an idle section navigation before its categories can be opened', async () => {
        currentPlaylist.set(XTREAM_PLAYLIST);
        playlistId.set(PLAYLIST_ID);
        isContentInitialized.set(true);
        contentLoadStateByType.set({
            live: 'ready',
            vod: 'ready',
            series: 'ready',
        });
        TestBed.inject(XtreamWorkspaceRouteSession);
        await flushEffects();
        router.url = `/workspace/xtreams/${PLAYLIST_ID}/live`;
        routerEvents.next(new NavigationEnd(1, router.url, router.url));
        expect(selectedContentType()).toBe('live');
        expect(xtreamStore.resetStore).not.toHaveBeenCalled();
    });

    it('waits for an active catalog edit before resetting the route and uses the latest section', async () => {
        xtreamStore.checkPortalStatus.mockResolvedValue('active');
        const activity = TestBed.inject(SourceActivityService);
        const finishEdit = activity.begin([PLAYLIST_ID]);
        TestBed.inject(XtreamWorkspaceRouteSession);
        await flushEffects();
        expect(xtreamStore.resetStore).not.toHaveBeenCalled();
        expect(xtreamStore.initializeContent).not.toHaveBeenCalled();

        router.url = `/workspace/xtreams/${PLAYLIST_ID}/live`;
        routerEvents.next(new NavigationEnd(1, router.url, router.url));
        finishEdit();
        await flushEffects();
        await flushEffects();
        expect(xtreamStore.resetStore).toHaveBeenCalledTimes(1);
        expect(xtreamStore.setSelectedContentType).toHaveBeenLastCalledWith(
            'live'
        );
        expect(xtreamStore.initializeContent).toHaveBeenCalledTimes(1);
        await flushEffects();
        expect(activity.isBusy(PLAYLIST_ID)).toBe(false);
    });

    it('marks the routed section loading before status checks complete during playlist switches', async () => {
        const portalStatusCheck = createDeferred<PortalStatusType>();
        xtreamStore.checkPortalStatus.mockReturnValue(
            portalStatusCheck.promise
        );

        TestBed.inject(XtreamWorkspaceRouteSession);
        await flushEffects();

        expect(xtreamStore.resetStore).toHaveBeenCalledWith(PLAYLIST_ID);
        expect(xtreamStore.prepareContentLoading).toHaveBeenCalledWith('vod');
        expect(contentLoadStateByType().vod).toBe('loading');
        // The saved catalog is read while the account check is pending.
        expect(xtreamStore.initializeContent).toHaveBeenCalledWith(
            'vod',
            expect.any(Promise)
        );

        portalStatus.set('active');
        portalStatusCheck.resolve('active');
        await flushEffects();

        expect(xtreamStore.initializeContent).toHaveBeenCalledTimes(1);
    });

    it('prepares loading on navigation start when switching Xtream playlists', async () => {
        currentPlaylist.set(XTREAM_PLAYLIST);
        playlistId.set(PLAYLIST_ID);
        isContentInitialized.set(true);
        contentLoadStateByType.set({
            live: 'ready',
            vod: 'ready',
            series: 'ready',
        });

        TestBed.inject(XtreamWorkspaceRouteSession);
        await flushEffects();
        xtreamStore.prepareContentLoading.mockClear();

        routerEvents.next(
            new NavigationStart(
                1,
                `/workspace/xtreams/${NEXT_PLAYLIST_ID}/live`
            )
        );

        expect(xtreamStore.prepareContentLoading).toHaveBeenCalledWith('live');
        expect(contentLoadStateByType().live).toBe('loading');
    });

    it('does not prepare loading on navigation start for category changes in the current playlist', async () => {
        currentPlaylist.set(XTREAM_PLAYLIST);
        playlistId.set(PLAYLIST_ID);
        isContentInitialized.set(true);
        contentLoadStateByType.set({
            live: 'ready',
            vod: 'ready',
            series: 'ready',
        });

        TestBed.inject(XtreamWorkspaceRouteSession);
        await flushEffects();
        xtreamStore.prepareContentLoading.mockClear();

        routerEvents.next(
            new NavigationStart(1, `/workspace/xtreams/${PLAYLIST_ID}/vod/202`)
        );

        expect(xtreamStore.prepareContentLoading).not.toHaveBeenCalled();
        expect(contentLoadStateByType().vod).toBe('ready');
    });

    it('reapplies a live route section after resetStore restores the default selection', async () => {
        router.url = `/workspace/xtreams/${PLAYLIST_ID}/live`;
        xtreamStore.checkPortalStatus.mockImplementation(async () => {
            portalStatus.set('active');
            return 'active';
        });

        TestBed.inject(XtreamWorkspaceRouteSession);
        await flushEffects();

        expect(xtreamStore.resetStore).toHaveBeenCalledWith(PLAYLIST_ID);
        expect(
            xtreamStore.reconcilePendingRestoreBlock.mock.invocationCallOrder[0]
        ).toBeGreaterThan(
            xtreamStore.setCurrentPlaylist.mock.invocationCallOrder[0]
        );
        expect(
            xtreamStore.reconcilePendingRestoreBlock.mock.invocationCallOrder[0]
        ).toBeLessThan(
            xtreamStore.fetchXtreamPlaylist.mock.invocationCallOrder[0]
        );
        expect(xtreamStore.setSelectedContentType).toHaveBeenCalledWith('live');
        expect(xtreamStore.prepareContentLoading).toHaveBeenCalledWith('live');
        expect(selectedContentType()).toBe('live');
        expect(
            xtreamStore.setSelectedContentType.mock.invocationCallOrder[0]
        ).toBeGreaterThan(xtreamStore.resetStore.mock.invocationCallOrder[0]);
    });

    it('does not bootstrap again when the store already holds the active playlist', async () => {
        router.url = `/workspace/xtreams/${PLAYLIST_ID}/vod/101`;
        currentPlaylist.set(XTREAM_PLAYLIST);
        playlistId.set(PLAYLIST_ID);
        isContentInitialized.set(true);
        contentLoadStateByType.set({
            live: 'ready',
            vod: 'ready',
            series: 'ready',
        });

        TestBed.inject(XtreamWorkspaceRouteSession);
        await flushEffects();

        expect(xtreamStore.setSelectedContentType).toHaveBeenCalledWith('vod');
        expect(xtreamStore.setSelectedCategory).toHaveBeenCalledWith(101);
        expect(xtreamStore.resetStore).not.toHaveBeenCalled();
        expect(xtreamStore.fetchXtreamPlaylist).not.toHaveBeenCalled();
        expect(xtreamStore.checkPortalStatus).not.toHaveBeenCalled();
        expect(xtreamStore.initializeContent).not.toHaveBeenCalled();
    });

    it('updates the active source name without reloading its session or catalog', async () => {
        activePlaylist.set({
            ...ACTIVE_PLAYLIST,
            title: 'Renamed on another device',
        });
        currentPlaylist.set(XTREAM_PLAYLIST);
        playlistId.set(PLAYLIST_ID);
        isContentInitialized.set(true);
        contentLoadStateByType.set({
            live: 'ready',
            vod: 'ready',
            series: 'ready',
        });
        TestBed.inject(XtreamWorkspaceRouteSession);
        await flushEffects();
        expect(currentPlaylist()?.name).toBe('Renamed on another device');
        expect(currentPlaylist()?.title).toBe('Renamed on another device');
        expect(xtreamStore.resetStore).not.toHaveBeenCalled();
        expect(xtreamStore.fetchXtreamPlaylist).not.toHaveBeenCalled();
        expect(xtreamStore.checkPortalStatus).not.toHaveBeenCalled();
        expect(xtreamStore.initializeContent).not.toHaveBeenCalled();
    });

    it('does not treat blank and null Xtream connection metadata as a playlist change', async () => {
        router.url = `/workspace/xtreams/${PLAYLIST_ID}/vod/101`;
        activePlaylist.set({
            ...ACTIVE_PLAYLIST,
            origin: '',
            referrer: '',
            userAgent: '',
        } as PlaylistMeta);
        currentPlaylist.set(XTREAM_PLAYLIST_WITH_NULL_OPTIONALS);
        playlistId.set(PLAYLIST_ID);
        isContentInitialized.set(true);
        contentLoadStateByType.set({
            live: 'ready',
            vod: 'ready',
            series: 'ready',
        });

        TestBed.inject(XtreamWorkspaceRouteSession);
        await flushEffects();

        expect(xtreamStore.resetStore).not.toHaveBeenCalled();
        expect(xtreamStore.fetchXtreamPlaylist).not.toHaveBeenCalled();
        expect(xtreamStore.checkPortalStatus).not.toHaveBeenCalled();
        expect(xtreamStore.initializeContent).not.toHaveBeenCalled();
    });

    it('does not reinitialize content when switching categories in an initialized playlist', async () => {
        router.url = `/workspace/xtreams/${PLAYLIST_ID}/vod/101`;
        xtreamStore.checkPortalStatus.mockImplementation(async () => {
            portalStatus.set('active');
            return 'active';
        });

        TestBed.inject(XtreamWorkspaceRouteSession);
        await flushEffects();
        await flushEffects();

        expect(isContentInitialized()).toBe(true);

        xtreamStore.resetStore.mockClear();
        xtreamStore.fetchXtreamPlaylist.mockClear();
        xtreamStore.checkPortalStatus.mockClear();
        xtreamStore.initializeContent.mockClear();
        xtreamStore.setSelectedContentType.mockClear();
        xtreamStore.setSelectedCategory.mockClear();

        router.url = `/workspace/xtreams/${PLAYLIST_ID}/vod/202`;
        routerEvents.next(new NavigationEnd(1, router.url, router.url));
        await flushEffects();

        expect(xtreamStore.setSelectedContentType).toHaveBeenCalledWith('vod');
        expect(xtreamStore.setSelectedCategory).toHaveBeenCalledWith(202);
        expect(selectedCategoryId()).toBe(202);
        expect(xtreamStore.resetStore).not.toHaveBeenCalled();
        expect(xtreamStore.fetchXtreamPlaylist).not.toHaveBeenCalled();
        expect(xtreamStore.checkPortalStatus).not.toHaveBeenCalled();
        expect(xtreamStore.initializeContent).not.toHaveBeenCalled();
    });

    it('preserves the selected live category during query-only search navigation', async () => {
        router.url = `/workspace/xtreams/${PLAYLIST_ID}/live`;
        currentPlaylist.set(XTREAM_PLAYLIST);
        playlistId.set(PLAYLIST_ID);
        isContentInitialized.set(true);
        contentLoadStateByType.set({
            live: 'ready',
            vod: 'ready',
            series: 'ready',
        });

        TestBed.inject(XtreamWorkspaceRouteSession);
        await flushEffects();

        selectedCategoryId.set(101);
        xtreamStore.setSelectedCategory.mockClear();

        router.url = `/workspace/xtreams/${PLAYLIST_ID}/live?q=world`;
        routerEvents.next(new NavigationEnd(1, router.url, router.url));
        await flushEffects();

        expect(xtreamStore.setSelectedCategory).not.toHaveBeenCalledWith(null);
        expect(selectedCategoryId()).toBe(101);
    });

    it('does not rehydrate cached offline content when switching categories in a ready section', async () => {
        router.url = `/workspace/xtreams/${PLAYLIST_ID}/vod/101`;
        currentPlaylist.set(XTREAM_PLAYLIST);
        playlistId.set(PLAYLIST_ID);
        portalStatus.set('unavailable');
        isContentInitialized.set(true);
        contentLoadStateByType.set({
            live: 'idle',
            vod: 'ready',
            series: 'idle',
        });

        TestBed.inject(XtreamWorkspaceRouteSession);
        await flushEffects();

        expect(xtreamStore.setSelectedContentType).toHaveBeenCalledWith('vod');
        expect(xtreamStore.setSelectedCategory).toHaveBeenCalledWith(101);
        expect(selectedCategoryId()).toBe(101);
        expect(xtreamStore.hasUsableOfflineCache).not.toHaveBeenCalled();
        expect(xtreamStore.hydrateCachedContent).not.toHaveBeenCalled();
        expect(xtreamStore.initializeContent).not.toHaveBeenCalled();
    });

    it('hydrates an offline cached type once and skips later category hydrations', async () => {
        router.url = `/workspace/xtreams/${PLAYLIST_ID}/series`;
        currentPlaylist.set(XTREAM_PLAYLIST);
        playlistId.set(PLAYLIST_ID);
        portalStatus.set('unavailable');
        isContentInitialized.set(true);
        hasUsableOfflineCache = true;
        contentLoadStateByType.set({
            live: 'idle',
            vod: 'ready',
            series: 'idle',
        });

        TestBed.inject(XtreamWorkspaceRouteSession);
        await flushEffects();

        expect(xtreamStore.hasUsableOfflineCache).toHaveBeenCalledWith(
            'series'
        );
        expect(xtreamStore.hydrateCachedContent).toHaveBeenCalledWith('series');
        expect(contentLoadStateByType().series).toBe('ready');

        xtreamStore.hasUsableOfflineCache.mockClear();
        xtreamStore.hydrateCachedContent.mockClear();
        xtreamStore.setSelectedCategory.mockClear();

        router.url = `/workspace/xtreams/${PLAYLIST_ID}/series/303`;
        routerEvents.next(new NavigationEnd(1, router.url, router.url));
        await flushEffects();

        expect(xtreamStore.setSelectedCategory).toHaveBeenCalledWith(303);
        expect(xtreamStore.hasUsableOfflineCache).not.toHaveBeenCalled();
        expect(xtreamStore.hydrateCachedContent).not.toHaveBeenCalled();
        expect(xtreamStore.initializeContent).not.toHaveBeenCalled();
    });

    it('waits for the account check when the cached-first kill switch is off', async () => {
        localStorage.setItem(XTREAM_CACHED_FIRST_KILL_SWITCH_KEY, 'off');
        try {
            const portalStatusCheck = createDeferred<PortalStatusType>();
            xtreamStore.checkPortalStatus.mockReturnValue(
                portalStatusCheck.promise
            );

            TestBed.inject(XtreamWorkspaceRouteSession);
            await flushEffects();
            expect(xtreamStore.initializeContent).not.toHaveBeenCalled();

            portalStatus.set('active');
            portalStatusCheck.resolve('active');
            await flushEffects();
            expect(xtreamStore.initializeContent).toHaveBeenCalledWith(
                'vod',
                undefined
            );
        } finally {
            localStorage.removeItem(XTREAM_CACHED_FIRST_KILL_SWITCH_KEY);
        }
    });

    it.each(['expired', 'inactive', 'unavailable'] as const)(
        'blocks %s portals: an early start is told the account is not active',
        async (status) => {
            xtreamStore.checkPortalStatus.mockImplementation(async () => {
                portalStatus.set(status);
                return status;
            });

            TestBed.inject(XtreamWorkspaceRouteSession);
            await flushEffects();

            expect(xtreamStore.checkPortalStatus).toHaveBeenCalled();
            expect(xtreamStore.setContentInitBlockReason).toHaveBeenCalledWith(
                status
            );
            // Started ahead of the check, but told the account is not active.
            await expect(
                xtreamStore.initializeContent.mock.calls[0][1]
            ).resolves.toBe(false);
        }
    );

    it.each(['expired', 'inactive', 'unavailable'] as const)(
        'hydrates cached content for %s portals',
        async (status) => {
            hasUsableOfflineCache = true;
            activePlaylist.set(UPDATED_ACTIVE_PLAYLIST);
            xtreamStore.checkPortalStatus.mockImplementation(async () => {
                portalStatus.set(status);
                return status;
            });

            TestBed.inject(XtreamWorkspaceRouteSession);
            await flushEffects();
            await flushEffects();

            expect(xtreamStore.checkPortalStatus).toHaveBeenCalled();
            expect(xtreamStore.hasUsableOfflineCache).toHaveBeenCalledWith(
                'vod'
            );
            expect(xtreamStore.setContentInitBlockReason).toHaveBeenCalledWith(
                null
            );
            expect(xtreamStore.hydrateCachedContent).toHaveBeenCalledWith(
                'vod'
            );
            // Started ahead of the check, but told the account is not active.
            await expect(
                xtreamStore.initializeContent.mock.calls[0][1]
            ).resolves.toBe(false);
        }
    );

    it('finishes the cached view when a refused early start already loaded the section', async () => {
        hasUsableOfflineCache = true;
        activePlaylist.set(UPDATED_ACTIVE_PLAYLIST);
        // The routed type is saved; a later one would need the provider.
        xtreamStore.initializeContent.mockImplementationOnce(
            async (_type?: string, accountActive?: Promise<boolean>) => {
                contentLoadStateByType.set({
                    live: 'loading',
                    vod: 'ready',
                    series: 'loading',
                });
                await accountActive;
                contentLoadStateByType.set({
                    live: 'error',
                    vod: 'ready',
                    series: 'error',
                });
            }
        );
        xtreamStore.checkPortalStatus.mockImplementation(async () => {
            portalStatus.set('expired');
            return 'expired';
        });

        TestBed.inject(XtreamWorkspaceRouteSession);
        await flushEffects();
        await flushEffects();

        expect(xtreamStore.hydrateCachedContent).toHaveBeenCalledWith('vod');
        expect(isContentInitialized()).toBe(true);
        expect(contentInitBlockReason()).toBeNull();
    });

    it('keeps active cached playlists on the normal initialization path', async () => {
        hasUsableOfflineCache = true;
        activePlaylist.set(UPDATED_ACTIVE_PLAYLIST);
        xtreamStore.checkPortalStatus.mockImplementation(async () => {
            portalStatus.set('active');
            return 'active';
        });

        TestBed.inject(XtreamWorkspaceRouteSession);
        await flushEffects();
        await flushEffects();

        expect(xtreamStore.checkPortalStatus).toHaveBeenCalled();
        expect(xtreamStore.hasUsableOfflineCache).not.toHaveBeenCalled();
        expect(xtreamStore.initializeContent).toHaveBeenCalled();
        expect(xtreamStore.hydrateCachedContent).not.toHaveBeenCalled();
    });

    it('hydrates cached search routes when any Xtream content is persisted', async () => {
        router.url = `/workspace/xtreams/${PLAYLIST_ID}/search`;
        hasUsableOfflineCache = true;
        activePlaylist.set(UPDATED_ACTIVE_PLAYLIST);
        xtreamStore.checkPortalStatus.mockImplementation(async () => {
            portalStatus.set('unavailable');
            return 'unavailable';
        });

        TestBed.inject(XtreamWorkspaceRouteSession);
        await flushEffects();
        await flushEffects();

        expect(xtreamStore.checkPortalStatus).toHaveBeenCalled();
        expect(xtreamStore.hasUsableOfflineCache).toHaveBeenCalledWith(
            'search'
        );
        expect(xtreamStore.setContentInitBlockReason).toHaveBeenCalledWith(
            null
        );
        expect(xtreamStore.hydrateCachedContent).toHaveBeenCalledWith('search');
        // Started ahead of the check, but told the account is not active.
        await expect(
            xtreamStore.initializeContent.mock.calls[0][1]
        ).resolves.toBe(false);
    });

    it('rebootstraps the current Xtream playlist when its connection details change', async () => {
        activePlaylist.set(UPDATED_ACTIVE_PLAYLIST);
        currentPlaylist.set(XTREAM_PLAYLIST);
        playlistId.set(PLAYLIST_ID);
        xtreamStore.checkPortalStatus.mockImplementation(async () => {
            portalStatus.set('active');
            return 'active';
        });

        TestBed.inject(XtreamWorkspaceRouteSession);
        await flushEffects();
        await flushEffects();

        expect(xtreamStore.resetStore).toHaveBeenCalledWith(PLAYLIST_ID);
        expect(xtreamStore.setCurrentPlaylist).toHaveBeenCalledWith(
            expect.objectContaining({
                id: PLAYLIST_ID,
                serverUrl: UPDATED_ACTIVE_PLAYLIST.serverUrl,
            })
        );
        expect(xtreamStore.checkPortalStatus).toHaveBeenCalled();
    });

    it('does not clear a cancelled block while an active portal bootstrap finishes', async () => {
        xtreamStore.checkPortalStatus.mockImplementation(async () => {
            portalStatus.set('active');
            return 'active';
        });
        contentInitBlockReason.set('cancelled');

        TestBed.inject(XtreamWorkspaceRouteSession);
        await flushEffects();

        expect(xtreamStore.checkPortalStatus).toHaveBeenCalled();
        expect(xtreamStore.setContentInitBlockReason).not.toHaveBeenCalledWith(
            null
        );
    });
});
