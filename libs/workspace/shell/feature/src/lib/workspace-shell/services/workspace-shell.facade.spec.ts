import { PlaylistSwitcherOpenService } from '@iptvnator/playlist/shared/ui';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { NavigationEnd, Router } from '@angular/router';
import { Store } from '@ngrx/store';
import { TranslateService } from '@ngx-translate/core';
import { Observable, of } from 'rxjs';
import {
    PlaylistRefreshActionService,
    type XtreamRefreshPreparationState,
} from '@iptvnator/playlist/shared/ui';
import { PlaylistContextFacade } from '@iptvnator/playlist/shared/util';
import {
    PORTAL_EXTERNAL_PLAYBACK,
    WorkspaceFavoriteFoldersPanel,
    WorkspaceHeaderContextService,
    WorkspaceViewCommandService,
} from '@iptvnator/portal/shared/util';
import { StalkerStore } from '@iptvnator/portal/stalker/data-access/store';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access/store';
import { loadProvidedPortalStores } from './portal-stores/portal-stores.testing';
import { WorkspacePortalStoresService } from './portal-stores/workspace-portal-stores.service';
import { RuntimeCapabilitiesService, SettingsStore } from '@iptvnator/services';
import { DownloadsService } from '@iptvnator/services/downloads';
import { PlaylistMeta } from '@iptvnator/shared/interfaces';
import {
    WorkspaceShellContextDrawerService,
    WorkspaceStartupPreferencesService,
    WORKSPACE_SHELL_ACTIONS,
} from '@iptvnator/workspace/shell/util';
import { RecentCommandsService } from '../../recent-commands';
import { WorkspaceKeyboardShortcutsService } from '../../workspace-keyboard-shortcuts/workspace-keyboard-shortcuts.service';
import { WorkspacePlayerCommandsContributor } from '../../workspace-player-commands';
import { XTREAM_LOCAL_LOAD_OVERLAY_DELAY_MS } from './helpers/workspace-shell-constants';
import { WorkspaceShellFacade } from './workspace-shell.facade';
import { WorkspaceShellCatalogSyncService } from './workspace-shell-catalog-sync.service';
import { WorkspaceShellStalkerCatalogSyncService } from './workspace-shell-stalker-catalog-sync.service';
import { WorkspaceShellXtreamImportService } from './workspace-shell-xtream-import.service';
import { WorkspaceShellCommandPaletteService } from './workspace-shell-command-palette.service';
import { WorkspaceShellHeaderService } from './workspace-shell-header.service';
import { WorkspaceShellRouteStateService } from './workspace-shell-route-state.service';
import { WorkspaceShellSearchSyncService } from './workspace-shell-search-sync.service';
import { WorkspaceShellSearchService } from './workspace-shell-search.service';

class MockXtreamStore {
    readonly recentItems = signal<unknown[]>([]);
    readonly searchTerm = signal('');
    readonly categorySearchTerm = signal('');
    readonly isImporting = signal(false);
    readonly isAwaitingRestoreImport = signal(false);
    readonly isCancellingImport = signal(false);
    readonly contentInitBlockReason = signal(null);
    readonly isSourceSignalBlocked = signal(false);
    readonly activeImportSessionId = signal<string | null>(null);
    readonly contentLoadStateByType = signal<Record<string, string>>({});
    readonly selectedContentType = signal<string | null>(null);
    readonly currentPlaylist = signal<unknown>(null);
    readonly playlistId = signal<string | null>('pl-1');
    readonly currentImportPhase = signal<string | null>(null);
    readonly activeImportContentType = signal<string | null>(null);
    readonly activeImportCurrentCount = signal(0);
    readonly activeImportTotalCount = signal(0);
    readonly getImportCount = signal(0);
    readonly itemsToImport = signal(0);
    readonly getSelectedCategory = signal<{
        category_name?: string;
        name?: string;
    } | null>(null);
    readonly selectedCategoryId = signal<number | null>(null);
    readonly vodStreams = signal<unknown[]>([{ id: 1 }]);
    readonly liveStreams = signal<unknown[]>([{ id: 2 }]);
    readonly serialStreams = signal<unknown[]>([{ id: 3 }]);

    setSearchTerm = jest.fn((term: string) => this.searchTerm.set(term));
    setCategorySearchTerm = jest.fn(this.categorySearchTerm.set);
    clearRecentItems = jest.fn();
}

class MockStalkerStore {
    readonly searchPhrase = signal('');
    readonly getSelectedCategoryLabel = signal({
        name: 'All Items',
        labelKey: null,
    });
    readonly itvFullListActive = signal(false);

    setSearchPhrase = jest.fn((term: string) => this.searchPhrase.set(term));
}

function createParseUrl(url: string): { queryParams: Record<string, unknown> } {
    const parsed = new URL(url, 'http://localhost');
    const queryParams: Record<string, unknown> = {};

    parsed.searchParams.forEach((value, key) => {
        const currentValue = queryParams[key];
        queryParams[key] =
            currentValue === undefined
                ? value
                : [...[currentValue].flat(), value];
    });

    return { queryParams };
}

describe('WorkspaceShellFacade', () => {
    type PlaylistSignalMeta = PlaylistMeta & {
        serverUrl?: string;
        macAddress?: string;
    };
    const createPlaylistMeta = (_id: string, title: string): PlaylistMeta => ({
        _id,
        title,
        count: 0,
        importDate: '2026-01-01T00:00:00.000Z',
        autoRefresh: false,
    });

    let facade: WorkspaceShellFacade;
    const paletteIds = async () =>
        (await facade.loadCommandPaletteCommands()).map(({ id }) => id);
    let searchSync: WorkspaceShellSearchSyncService;
    let recentCommands: {
        entries: jest.Mock;
        record: jest.Mock;
        prune: jest.Mock;
    };
    let contextDrawer: { isOpen: jest.Mock };
    let playerCommands: {
        ensureEmbeddedMpvSupportLoaded: jest.Mock;
    };
    // Mirrors Navigation.trigger: 'imperative' is the app navigating,
    // 'popstate' is the user moving through browser history. Mutable so a
    // test can exercise the history-authoritative branch of the search sync.
    let navigationTrigger: 'imperative' | 'popstate';
    let router: {
        url: string;
        events: Observable<NavigationEnd>;
        navigate: jest.Mock;
        navigateByUrl: jest.Mock;
        parseUrl: jest.Mock;
        createUrlTree: jest.Mock;
        isActive: jest.Mock;
        currentNavigation: () => null;
        lastSuccessfulNavigation: () => { trigger: string };
    };
    let workspaceActions: {
        openAddPlaylistDialog: jest.Mock;
        openGlobalSearch: jest.Mock;
        openGlobalRecent: jest.Mock;
        openAccountInfo: jest.Mock;
        openStalkerAccountInfo: jest.Mock;
    };
    let storeDispatch: jest.Mock;
    let activePlaylistSignal: ReturnType<
        typeof signal<PlaylistSignalMeta | null>
    >;
    let playlistsSignal: ReturnType<typeof signal<PlaylistSignalMeta[]>>;
    let downloadsActiveCountSignal: ReturnType<typeof signal<number>>;
    let refreshPreparationSignal: ReturnType<
        typeof signal<XtreamRefreshPreparationState | null>
    >;
    let stalkerStore: MockStalkerStore;
    let showDashboardSignal: ReturnType<typeof signal<boolean>>;
    let startupPreferences: {
        getFirstAvailableWorkspacePath: jest.Mock;
        persistLastRestorablePath: jest.Mock;
        showDashboard: jest.Mock;
    };
    let runtime: {
        isElectron: boolean;
        isMacOS: boolean;
        supportsDownloads: boolean;
        supportsXtreamSqliteDataSource: boolean;
    };

    beforeEach(async () => {
        navigationTrigger = 'imperative';
        showDashboardSignal = signal(true);
        runtime = {
            isElectron: true,
            isMacOS: true,
            supportsDownloads: true,
            supportsXtreamSqliteDataSource: true,
        };

        activePlaylistSignal = signal<PlaylistSignalMeta | null>({
            ...createPlaylistMeta('pl-1', 'Playlist A'),
            serverUrl: 'http://example.com',
            recentlyViewed: [
                {
                    source: 'm3u',
                    id: 'recent-1',
                    url: 'https://example.com/recent-1.m3u8',
                    title: 'Recent 1',
                    category_id: 'live',
                    added_at: '2026-01-01T00:00:00.000Z',
                },
            ],
        });
        playlistsSignal = signal<PlaylistSignalMeta[]>([
            {
                ...createPlaylistMeta('pl-1', 'Playlist A'),
                serverUrl: 'http://example.com',
            },
            {
                ...createPlaylistMeta('pl-2', 'Playlist B'),
                macAddress: '00:11:22:33',
            },
        ]);
        downloadsActiveCountSignal = signal(0);
        refreshPreparationSignal = signal<XtreamRefreshPreparationState | null>(
            null
        );

        router = {
            url: '/workspace/xtreams/pl-1/vod',
            events: of(
                new NavigationEnd(
                    1,
                    '/workspace/xtreams/pl-1/vod',
                    '/workspace/xtreams/pl-1/vod'
                )
            ),
            navigate: jest.fn().mockResolvedValue(true),
            navigateByUrl: jest.fn().mockResolvedValue(true),
            parseUrl: jest.fn((url: string) => createParseUrl(url)),
            createUrlTree: jest.fn(),
            isActive: jest.fn(),
            currentNavigation: () => null,
            lastSuccessfulNavigation: () => ({
                trigger: navigationTrigger,
                extras: {},
            }),
        };
        workspaceActions = {
            openAddPlaylistDialog: jest.fn(),
            openGlobalSearch: jest.fn(),
            openGlobalRecent: jest.fn(),
            openAccountInfo: jest.fn(),
            openStalkerAccountInfo: jest.fn(),
        };
        startupPreferences = {
            getFirstAvailableWorkspacePath: jest.fn((showDashboard: boolean) =>
                showDashboard ? '/workspace/dashboard' : '/workspace/sources'
            ),
            persistLastRestorablePath: jest.fn(),
            showDashboard: jest.fn(() => showDashboardSignal()),
        };
        storeDispatch = jest.fn();
        stalkerStore = new MockStalkerStore();
        recentCommands = {
            entries: jest.fn().mockReturnValue([]),
            record: jest.fn(),
            prune: jest.fn(),
        };
        playerCommands = {
            ensureEmbeddedMpvSupportLoaded: jest.fn(),
        };
        contextDrawer = { isOpen: jest.fn(() => false) };

        const selectSignal = jest.fn().mockReturnValue(playlistsSignal);

        TestBed.configureTestingModule({
            providers: [
                WorkspaceShellFacade,
                WorkspaceShellRouteStateService,
                WorkspaceShellSearchSyncService,
                WorkspaceShellSearchService,
                WorkspaceShellHeaderService,
                WorkspaceShellXtreamImportService,
                WorkspaceShellCatalogSyncService,
                WorkspaceShellStalkerCatalogSyncService,
                WorkspaceShellCommandPaletteService,
                {
                    provide: WorkspaceKeyboardShortcutsService,
                    useValue: { openShortcutsDialog: jest.fn() },
                },
                {
                    provide: WorkspaceShellContextDrawerService,
                    useValue: contextDrawer,
                },
                { provide: Router, useValue: router },
                {
                    provide: Store,
                    useValue: {
                        selectSignal,
                        dispatch: storeDispatch,
                    },
                },
                {
                    provide: XtreamStore,
                    useClass: MockXtreamStore,
                },
                {
                    provide: StalkerStore,
                    useValue: stalkerStore,
                },
                {
                    provide: PORTAL_EXTERNAL_PLAYBACK,
                    useValue: {
                        activeSession: signal(null),
                        visibleSession: signal(null),
                        closeSession: jest.fn(),
                        dismissActiveSession: jest.fn(),
                    },
                },
                {
                    provide: PlaylistContextFacade,
                    useValue: {
                        activePlaylist: activePlaylistSignal,
                    },
                },
                {
                    provide: PlaylistRefreshActionService,
                    useValue: {
                        canRefresh: jest.fn(() => true),
                        isRefreshing: signal(false),
                        refreshPreparation:
                            refreshPreparationSignal.asReadonly(),
                        refresh: jest.fn(),
                    },
                },
                {
                    provide: SettingsStore,
                    useValue: {
                        showExternalPlaybackBar: signal(true),
                    },
                },
                {
                    provide: RuntimeCapabilitiesService,
                    useValue: runtime,
                },
                {
                    provide: DownloadsService,
                    useValue: {
                        activeCount: downloadsActiveCountSignal,
                    },
                },
                {
                    provide: MatDialog,
                    useValue: {
                        openDialogs: [],
                        open: jest.fn().mockReturnValue({
                            afterClosed: () => of(undefined),
                        }),
                    },
                },
                {
                    provide: WORKSPACE_SHELL_ACTIONS,
                    useValue: workspaceActions,
                },
                {
                    provide: WorkspaceStartupPreferencesService,
                    useValue: startupPreferences,
                },
                {
                    provide: TranslateService,
                    useValue: {
                        instant: (
                            key: string,
                            params?: Record<string, string | number>
                        ) => {
                            if (
                                key ===
                                    'WORKSPACE.SHELL.XTREAM_IMPORT_PROGRESS' &&
                                params
                            ) {
                                return `${params['type']} imported: ${params['current']} / ${params['total']}`;
                            }

                            if (
                                key ===
                                    'WORKSPACE.SHELL.XTREAM_REFRESH_PROGRESS' &&
                                params
                            ) {
                                return `Local records processed: ${params['current']} / ${params['total']}`;
                            }

                            return key;
                        },
                        get: (key: string) => of(key),
                        stream: (key: string) => of(key),
                        onLangChange: of(null),
                        onTranslationChange: of(null),
                        onDefaultLangChange: of(null),
                        currentLang: 'en',
                        defaultLang: 'en',
                    },
                },
                {
                    provide: RecentCommandsService,
                    useValue: recentCommands,
                },
                {
                    provide: WorkspacePlayerCommandsContributor,
                    useValue: playerCommands,
                },
            ],
        });
        await loadProvidedPortalStores({ xtream: true, stalker: true });

        facade = TestBed.inject(WorkspaceShellFacade);
        searchSync = TestBed.inject(WorkspaceShellSearchSyncService);
    });

    it('derives desktop shell flags from runtime capabilities', () => {
        expect(facade.isElectron).toBe(true);
        expect(facade.isMacOS).toBe(true);

        runtime.isElectron = false;
        runtime.isMacOS = false;

        expect(facade.isElectron).toBe(false);
        expect(facade.isMacOS).toBe(false);
    });

    it('exposes the global active download count and derives activity when supported', () => {
        downloadsActiveCountSignal.set(3);

        expect(facade.activeDownloadsCount()).toBe(3);
        expect(facade.hasActiveDownloads()).toBe(true);
    });

    it('hides the active download count when downloads are unsupported', () => {
        runtime.supportsDownloads = false;
        downloadsActiveCountSignal.set(3);

        expect(facade.activeDownloadsCount()).toBe(0);
        expect(facade.hasActiveDownloads()).toBe(false);
    });

    it('routes dashboard search Enter into the active Xtream playlist search', async () => {
        const xtreamStore = TestBed.inject(
            XtreamStore
        ) as unknown as MockXtreamStore;

        facade.currentUrl.set('/workspace/dashboard');
        router.navigate.mockClear();

        facade.onSearchEnter('Matrix');
        // The term reaches the store once it has loaded.
        await TestBed.inject(WorkspacePortalStoresService).loadXtream();

        expect(xtreamStore.setSearchTerm).toHaveBeenCalledWith('Matrix');
        expect(router.navigate).toHaveBeenCalledWith(
            ['/workspace', 'xtreams', 'pl-1', 'search'],
            {
                queryParams: { q: 'Matrix' },
            }
        );
    });

    it('uses a loading label for remote Xtream fetch phases', () => {
        const xtreamStore = TestBed.inject(
            XtreamStore
        ) as unknown as MockXtreamStore;
        const xtreamImport = TestBed.inject(WorkspaceShellXtreamImportService);

        xtreamStore.currentImportPhase.set('loading-categories');
        expect(xtreamImport.xtreamImportPhaseLabel()).toBe(
            'WORKSPACE.SHELL.XTREAM_IMPORT_LOADING'
        );

        xtreamStore.currentImportPhase.set('loading-live');
        expect(xtreamImport.xtreamImportPhaseLabel()).toBe(
            'WORKSPACE.SHELL.XTREAM_IMPORT_LOADING'
        );
        expect(xtreamImport.xtreamImportSourceLabel()).toBe(
            'WORKSPACE.SHELL.XTREAM_IMPORT_REMOTE_BADGE'
        );
        expect(xtreamImport.xtreamImportDetailLabel()).toBe(
            'WORKSPACE.SHELL.XTREAM_IMPORT_DETAIL_REMOTE'
        );

        xtreamStore.currentImportPhase.set('saving-categories');
        expect(xtreamImport.xtreamImportPhaseLabel()).toBe(
            'WORKSPACE.SHELL.XTREAM_IMPORT_SAVING'
        );

        xtreamStore.currentImportPhase.set('saving-content');
        expect(xtreamImport.xtreamImportPhaseLabel()).toBe(
            'WORKSPACE.SHELL.XTREAM_IMPORT_SAVING'
        );
        expect(xtreamImport.xtreamImportSourceLabel()).toBe(
            'WORKSPACE.SHELL.XTREAM_IMPORT_LOCAL_BADGE'
        );
        expect(xtreamImport.xtreamImportDetailLabel()).toBe(
            'WORKSPACE.SHELL.XTREAM_IMPORT_DETAIL_LOCAL'
        );
    });

    it('describes a local-library read while cached content is loading', () => {
        const xtreamStore = TestBed.inject(
            XtreamStore
        ) as unknown as MockXtreamStore;
        const xtreamImport = TestBed.inject(WorkspaceShellXtreamImportService);

        xtreamStore.currentImportPhase.set('loading-cached');

        expect(xtreamImport.xtreamImportPhaseLabel()).toBe(
            'WORKSPACE.SHELL.XTREAM_IMPORT_LOADING_CACHED'
        );
        expect(xtreamImport.xtreamImportSourceLabel()).toBe(
            'WORKSPACE.SHELL.XTREAM_IMPORT_LOCAL_BADGE'
        );
        expect(xtreamImport.xtreamImportDetailLabel()).toBe(
            'WORKSPACE.SHELL.XTREAM_IMPORT_DETAIL_CACHED'
        );
    });

    it('shows the Xtream overlay during refresh preparation for the active playlist', () => {
        expect(facade.showContextPanel()).toBe(true);
        refreshPreparationSignal.set({
            playlistId: 'pl-1',
            operationId: 'xtream-refresh-op',
            phase: 'collecting-user-data',
        });

        expect(facade.showXtreamImportOverlay()).toBe(true);
        // Its categories are being deleted: the column stays, frozen.
        expect(facade.showContextPanel()).toBe(true);
        expect(facade.isContextPanelFrozen()).toBe(true);
    });

    it('keeps a slow cache-only Xtream import session blocking and cancellable', () => {
        jest.useFakeTimers();
        try {
            const xtreamStore = TestBed.inject(
                XtreamStore
            ) as unknown as MockXtreamStore;
            const xtreamImport = TestBed.inject(
                WorkspaceShellXtreamImportService
            );
            xtreamStore.activeImportSessionId.set('xtream-import-session');
            TestBed.tick();

            // A saved-catalog read waits out the show delay so a quick one
            // never flashes the overlay, but stays cancellable meanwhile.
            expect(xtreamStore.isImporting()).toBe(false);
            expect(facade.showXtreamImportOverlay()).toBe(false);
            expect(xtreamImport.canCancelXtreamImport()).toBe(true);

            jest.advanceTimersByTime(XTREAM_LOCAL_LOAD_OVERLAY_DELAY_MS);

            expect(facade.showXtreamImportOverlay()).toBe(true);
            expect(xtreamImport.canCancelXtreamImport()).toBe(true);
        } finally {
            jest.useRealTimers();
        }
    });

    it('shows the Xtream overlay during refresh preparation on the dashboard', () => {
        facade.currentUrl.set('/workspace/dashboard');
        refreshPreparationSignal.set({
            playlistId: 'dashboard-xtream-playlist',
            operationId: 'xtream-refresh-op',
            phase: 'collecting-user-data',
        });

        expect(facade.showXtreamImportOverlay()).toBe(true);
    });

    it('does not show the Xtream overlay for another playlist refresh preparation', () => {
        refreshPreparationSignal.set({
            playlistId: 'other-playlist',
            operationId: 'xtream-refresh-op',
            phase: 'collecting-user-data',
        });

        expect(facade.showXtreamImportOverlay()).toBe(false);
    });

    it('prefers refresh-preparation labels over import labels', () => {
        const xtreamStore = TestBed.inject(
            XtreamStore
        ) as unknown as MockXtreamStore;
        const xtreamImport = TestBed.inject(WorkspaceShellXtreamImportService);

        xtreamStore.isImporting.set(true);
        xtreamStore.currentImportPhase.set('loading-categories');
        xtreamStore.activeImportContentType.set('vod');
        xtreamStore.activeImportCurrentCount.set(2);
        xtreamStore.activeImportTotalCount.set(20);
        refreshPreparationSignal.set({
            playlistId: 'pl-1',
            operationId: 'xtream-refresh-op',
            phase: 'deleting-content',
            current: 5,
            total: 10,
        });

        expect(xtreamImport.xtreamImportTitleLabel()).toBe(
            'WORKSPACE.SHELL.XTREAM_REFRESH_TITLE'
        );
        expect(xtreamImport.xtreamImportSourceLabel()).toBe(
            'WORKSPACE.SHELL.XTREAM_IMPORT_LOCAL_BADGE'
        );
        expect(xtreamImport.xtreamImportPhaseLabel()).toBe(
            'WORKSPACE.SHELL.XTREAM_REFRESH_DELETING_CONTENT'
        );
        expect(xtreamImport.xtreamImportDetailLabel()).toBe(
            'WORKSPACE.SHELL.XTREAM_REFRESH_DETAIL_LOCAL'
        );
        expect(xtreamImport.xtreamImportProgressLabel()).toBe(
            'Local records processed: 5 / 10'
        );
    });

    it('builds a type-aware xtream import progress label', () => {
        const xtreamStore = TestBed.inject(
            XtreamStore
        ) as unknown as MockXtreamStore;
        const xtreamImport = TestBed.inject(WorkspaceShellXtreamImportService);

        xtreamStore.activeImportContentType.set('vod');
        xtreamStore.activeImportCurrentCount.set(20);
        xtreamStore.activeImportTotalCount.set(12323);

        expect(xtreamImport.xtreamImportTypeLabel()).toBe(
            'WORKSPACE.SHELL.RAIL_MOVIES'
        );
        expect(xtreamImport.xtreamImportProgressLabel()).toBe(
            'WORKSPACE.SHELL.RAIL_MOVIES imported: 20 / 12,323'
        );
    });

    it('keeps stalker local-filter routes on the same page and syncs q', () => {
        router.navigate.mockClear();
        router.navigateByUrl.mockClear();
        facade.currentUrl.set('/workspace/stalker/pl-1/downloads');

        facade.onSearchEnter('Neo');
        TestBed.flushEffects();

        expect(router.navigate).not.toHaveBeenCalled();
        expect(router.navigateByUrl).toHaveBeenCalledWith(
            '/workspace/stalker/pl-1/downloads?q=Neo',
            {
                replaceUrl: true,
            }
        );
    });

    it('removes the q param when clearing a sources search', async () => {
        facade.appliedSearchQuery.set('matrix');
        facade.currentUrl.set('/workspace/sources?q=matrix');
        router.navigateByUrl.mockClear();

        facade.onSearchEnter('');
        TestBed.flushEffects();

        expect(router.navigateByUrl).toHaveBeenCalledWith(
            '/workspace/sources',
            {
                replaceUrl: true,
            }
        );
    });

    it('navigates to the global favorites route', () => {
        router.navigate.mockClear();
        facade.currentUrl.set('/workspace/xtreams/pl-1/vod');

        facade.navigateToGlobalFavorites();

        expect(router.navigate).toHaveBeenCalledWith([
            '/workspace/global-favorites',
        ]);
    });

    it('exposes loaded-only status for stalker itv searches', () => {
        facade.currentUrl.set('/workspace/stalker/pl-1/itv?q=cnn');
        searchSync.syncSearchFromRoute();
        TestBed.flushEffects();

        expect(stalkerStore.setSearchPhrase).toHaveBeenCalledWith('cnn');
        expect(facade.canUseSearch()).toBe(true);
        expect(facade.searchStatusLabel()).toBe(
            'WORKSPACE.SHELL.SEARCH_STATUS_LOADED_ONLY'
        );
    });

    it('drops the loaded-only status once the full ITV channel list is cached', () => {
        stalkerStore.itvFullListActive.set(true);
        facade.currentUrl.set('/workspace/stalker/pl-1/itv?q=cnn');
        searchSync.syncSearchFromRoute();
        TestBed.flushEffects();

        expect(facade.canUseSearch()).toBe(true);
        expect(facade.searchStatusLabel()).toBe('');
    });

    it('marks stalker radio search as loaded-only (radio always pages)', () => {
        facade.currentUrl.set('/workspace/stalker/pl-1/radio?q=jazz');
        searchSync.syncSearchFromRoute();
        TestBed.flushEffects();

        expect(stalkerStore.setSearchPhrase).toHaveBeenCalledWith('jazz');
        expect(facade.canUseSearch()).toBe(true);
        expect(facade.searchScopeLabel()).toBe(
            'WORKSPACE.SHELL.RAIL_RADIO / All Items'
        );
        // Radio has no full-list cache, so its local search only covers loaded
        // stations — surface the same "loaded only" hint as degraded ITV.
        expect(facade.searchStatusLabel()).toBe(
            'WORKSPACE.SHELL.SEARCH_STATUS_LOADED_ONLY'
        );
    });

    it('scopes Xtream search to the translated every-item label without a category', () => {
        const xtreamStore = TestBed.inject(
            XtreamStore
        ) as unknown as MockXtreamStore;

        facade.currentUrl.set('/workspace/xtreams/pl-1/vod?q=neo');
        searchSync.syncSearchFromRoute();
        TestBed.flushEffects();

        expect(facade.searchScopeLabel()).toBe(
            'WORKSPACE.SHELL.RAIL_MOVIES / PORTALS.ALL_CATEGORIES'
        );

        xtreamStore.selectedCategoryId.set(7);
        xtreamStore.getSelectedCategory.set({ name: 'Drama' });

        expect(facade.searchScopeLabel()).toBe(
            'WORKSPACE.SHELL.RAIL_MOVIES / Drama'
        );
    });

    it('applies q to Xtream category search on vod routes', () => {
        const xtreamStore = TestBed.inject(
            XtreamStore
        ) as unknown as MockXtreamStore;

        facade.currentUrl.set('/workspace/xtreams/pl-1/vod?q=neo');
        searchSync.syncSearchFromRoute();
        TestBed.flushEffects();

        expect(xtreamStore.setCategorySearchTerm).toHaveBeenCalledWith('neo');
        expect(xtreamStore.setSearchTerm).not.toHaveBeenCalled();
    });

    it('applies q to Xtream category search on live routes', () => {
        const xtreamStore = TestBed.inject(
            XtreamStore
        ) as unknown as MockXtreamStore;

        facade.currentUrl.set('/workspace/xtreams/pl-1/live?q=world');
        searchSync.syncSearchFromRoute();
        TestBed.flushEffects();

        expect(xtreamStore.setCategorySearchTerm).toHaveBeenCalledWith('world');
        expect(xtreamStore.setSearchTerm).not.toHaveBeenCalled();
    });

    it('enables local-filter search on playlist favorites routes', () => {
        facade.currentUrl.set('/workspace/playlists/pl-1/favorites?q=news');
        searchSync.syncSearchFromRoute();

        expect(facade.canUseSearch()).toBe(true);
        expect(facade.searchQuery()).toBe('news');
    });

    it('uses the translated global favorites scope label on the global favorites route', () => {
        facade.currentUrl.set('/workspace/global-favorites?q=news');
        searchSync.syncSearchFromRoute();

        expect(facade.searchScopeLabel()).toBe(
            'HOME.PLAYLISTS.GLOBAL_FAVORITES'
        );
    });

    it('shows the folder panel only when global Favorites publishes its live panel', () => {
        const folders = TestBed.inject(WorkspaceFavoriteFoldersPanel);
        facade.currentUrl.set('/workspace/global-favorites');
        expect(facade.showContextPanel()).toBe(false);

        folders.set({
            entries: [{ id: 'folder-1', name: 'Example folder', count: 0 }],
            selectedId: 'all',
            onSelect: jest.fn(),
            onCreate: jest.fn(),
            onCollapse: jest.fn(),
            onRename: jest.fn(),
            onRemove: jest.fn(),
        });

        expect(facade.contextPanel()).toBe('favorite-folders');
        expect(facade.showContextPanel()).toBe(true);
        expect(facade.hasContextPanelContent()).toBe(true);
        expect(facade.contextDrawerLabelKeys().aria).toBe(
            'WORKSPACE.FAVORITE_FOLDERS.OPEN_FOLDERS'
        );

        // Movie and series lists name the drawer themselves.
        folders.set({
            ...folders.state()!,
            kind: 'lists',
            drawerLabels: { aria: 'Example open', tooltip: 'Example lists' },
        });
        expect(facade.contextDrawerLabelKeys()).toEqual({
            aria: 'Example open',
            tooltip: 'Example lists',
        });

        facade.currentUrl.set('/workspace/global-recent');
        expect(facade.showContextPanel()).toBe(false);

        facade.currentUrl.set('/workspace/global-favorites');
        // Clearing channel folders leaves the lists panel in place.
        folders.clear();
        expect(facade.showContextPanel()).toBe(true);
        folders.clear('lists');
        expect(facade.showContextPanel()).toBe(false);
    });

    it('removes the dashboard rail link when dashboard is hidden', () => {
        showDashboardSignal.set(false);

        expect(facade.workspaceLinks()).toEqual([
            {
                icon: 'library_books',
                tooltip: 'WORKSPACE.SHELL.RAIL_SOURCES',
                path: ['/workspace/sources'],
            },
            {
                icon: 'search',
                tooltip: 'WORKSPACE.SHELL.RAIL_GLOBAL_SEARCH',
                path: ['/workspace/search'],
                exact: true,
            },
            {
                icon: 'favorite',
                tooltip: 'HOME.PLAYLISTS.GLOBAL_FAVORITES',
                path: ['/workspace/global-favorites'],
                exact: true,
            },
            {
                icon: 'history',
                tooltip: 'WORKSPACE.SHELL.RAIL_GLOBAL_RECENT',
                path: ['/workspace/global-recent'],
                exact: true,
            },
        ]);
    });

    it('keeps the global search rail link in the web runtime', () => {
        runtime.supportsXtreamSqliteDataSource = false;
        showDashboardSignal.set(false);
        const paths = () => facade.workspaceLinks().map((link) => link.path);

        expect(paths()).toContainEqual(['/workspace/search']);
        // Only M3U is left: a browser has nothing to search there.
        playlistsSignal.set([createPlaylistMeta('m3u', 'Local list')]);
        expect(paths()).not.toContainEqual(['/workspace/search']);
    });

    it('persists the last restorable route from navigation events', () => {
        expect(
            startupPreferences.persistLastRestorablePath
        ).toHaveBeenCalledWith('/workspace/xtreams/pl-1/vod');
    });

    it('uses the translated recent scope label on the global recent route', () => {
        facade.currentUrl.set('/workspace/global-recent?q=news');
        searchSync.syncSearchFromRoute();

        expect(facade.searchScopeLabel()).toBe('PORTALS.RECENTLY_VIEWED');
    });

    it('shows only actionable global commands on an empty dashboard', async () => {
        activePlaylistSignal.set(null);
        playlistsSignal.set([]);
        facade.currentUrl.set('/workspace/dashboard');

        const commands = await facade.loadCommandPaletteCommands();

        expect(commands.map((command) => command.id)).toEqual([
            'open-global-favorites',
            'open-global-recent',
            'open-downloads',
            'open-settings',
            'keyboard-shortcuts',
            'open-sources',
            'add-playlist-stalker',
            'add-playlist-xtream',
            'add-playlist-m3u',
            'add-playlist',
        ]);
        expect(commands.every((command) => command.group === 'global')).toBe(
            true
        );
        expect(commands.every((command) => command.enabled)).toBe(true);
    });

    it('opens the keyboard shortcuts from the palette', async () => {
        const open = jest.mocked(
            TestBed.inject(WorkspaceKeyboardShortcutsService)
                .openShortcutsDialog
        );
        facade.currentUrl.set('/workspace/dashboard');

        (await facade.loadCommandPaletteCommands())
            .find((command) => command.id === 'keyboard-shortcuts')
            ?.run({ query: '' });

        expect(open).toHaveBeenCalledTimes(1);
    });

    it('shows the global search command for M3U-only sources', async () => {
        activePlaylistSignal.set({
            _id: 'pl-m3u',
            title: 'Playlist M3U',
            count: 10,
            importDate: '2026-04-22T10:00:00.000Z',
            autoRefresh: false,
        });
        playlistsSignal.set([
            {
                _id: 'pl-m3u',
                title: 'Playlist M3U',
                count: 10,
                importDate: '2026-04-22T10:00:00.000Z',
                autoRefresh: false,
            },
        ]);
        facade.currentUrl.set('/workspace/dashboard');

        expect(await paletteIds()).toContain('global-search');
    });

    it('enables the global search command and input for a Stalker-only library', async () => {
        playlistsSignal.set([
            {
                _id: 'portal-a',
                title: 'Fixture Stalker portal',
                count: 0,
                importDate: '',
                autoRefresh: false,
                portalUrl: 'https://portal.example.test/portal.php',
                macAddress: '02:00:00:00:00:01',
            },
        ]);
        facade.currentUrl.set('/workspace/dashboard');
        expect(await paletteIds()).toContain('global-search');

        facade.currentUrl.set('/workspace/search');
        expect(facade.canUseSearch()).toBe(true);
    });

    it('does not enable global search for empty invalid playlist metadata', async () => {
        activePlaylistSignal.set(null);
        playlistsSignal.set([
            {
                _id: 'empty-playlist',
                title: 'Empty playlist',
            } as PlaylistSignalMeta,
        ]);
        facade.currentUrl.set('/workspace/search');

        expect(facade.canUseSearch()).toBe(false);
        expect(await paletteIds()).not.toContain('global-search');
    });

    it('hides global search in the web runtime when only M3U sources exist', async () => {
        runtime.supportsXtreamSqliteDataSource = false;
        playlistsSignal.set([
            {
                _id: 'pl-m3u',
                title: 'Playlist M3U',
                count: 10,
            } as PlaylistSignalMeta,
        ]);
        facade.currentUrl.set('/workspace/search');

        expect(facade.canUseSearch()).toBe(false);
        expect(await paletteIds()).not.toContain('global-search');
    });

    it('hides the downloads command when downloads are unsupported', async () => {
        runtime.supportsDownloads = false;
        activePlaylistSignal.set(null);
        playlistsSignal.set([]);
        facade.currentUrl.set('/workspace/dashboard');

        const commands = await facade.loadCommandPaletteCommands();

        expect(commands.map((command) => command.id)).not.toContain(
            'open-downloads'
        );
    });

    it('includes M3U navigation, playlist actions, and the programme guide on playlist routes', async () => {
        const headerContext = TestBed.inject(WorkspaceHeaderContextService);

        activePlaylistSignal.set({
            _id: 'pl-m3u',
            title: 'Playlist M3U',
            count: 10,
            importDate: '2026-04-22T10:00:00.000Z',
            autoRefresh: false,
        });
        facade.currentUrl.set('/workspace/playlists/pl-m3u/groups');
        headerContext.setAction({
            id: 'm3u-epg-guide',
            icon: 'grid_view',
            tooltipKey: 'TOP_MENU.OPEN_EPG_GUIDE',
            ariaLabelKey: 'TOP_MENU.OPEN_EPG_GUIDE',
            palette: {
                labelKey: 'TOP_MENU.OPEN_EPG_GUIDE',
                descriptionKey:
                    'WORKSPACE.SHELL.COMMANDS.OPEN_EPG_GUIDE_DESCRIPTION',
                keywords: ['epg', 'guide', 'schedule'],
                priority: 10,
            },
            run: jest.fn(),
        });

        const commands = await facade.loadCommandPaletteCommands();

        expect(commands.map((command) => command.id)).toEqual(
            expect.arrayContaining([
                'm3u-epg-guide',
                'go-to-all',
                'go-to-favorites',
                'go-to-recent',
                'playlist-info',
            ])
        );
        expect(
            commands.find((command) => command.id === 'm3u-epg-guide')?.group
        ).toBe('view');
        expect(commands.some((command) => command.id === 'account-info')).toBe(
            false
        );
    });

    it('shows a portal guide action only for its owning live route and folds the category panel while it is open', async () => {
        const headerContext = TestBed.inject(WorkspaceHeaderContextService);
        const open = signal(false);
        const id = 'xtream-epg-guide';
        headerContext.setAction({
            id,
            icon: 'grid_view',
            tooltipKey: 'TOP_MENU.OPEN_EPG_GUIDE',
            ariaLabelKey: 'TOP_MENU.OPEN_EPG_GUIDE',
            owner: {
                provider: 'xtreams',
                playlistId: 'synthetic-portal',
                section: 'live',
            },
            hidesContextPanel: open,
            palette: { labelKey: 'TOP_MENU.OPEN_EPG_GUIDE' },
            run: jest.fn(),
        });
        const commands = async () => await paletteIds();
        facade.currentUrl.set('/workspace/xtreams/synthetic-portal/live/1');
        expect(facade.headerShortcut()?.id).toBe(id);
        expect(await commands()).toContain(id);
        expect(facade.showContextPanel()).toBe(true);
        open.set(true);
        expect(facade.showContextPanel()).toBe(false);
        expect(facade.headerSidebarToggle()).toBeNull();
        facade.currentUrl.set('/workspace/xtreams/another-portal/live/1');
        expect(facade.headerShortcut()).toBeNull();
        expect(await commands()).not.toContain(id);
        expect(facade.showContextPanel()).toBe(true);
        facade.currentUrl.set('/workspace/xtreams/synthetic-portal/vod');
        expect(facade.headerShortcut()).toBeNull();
    });

    it('hides the category column while a failing Xtream source shows its signal screen', () => {
        const xtreamStore = TestBed.inject(
            XtreamStore
        ) as unknown as MockXtreamStore;
        facade.currentUrl.set('/workspace/xtreams/synthetic-portal/live/1');
        expect(facade.showContextPanel()).toBe(true);
        xtreamStore.isSourceSignalBlocked.set(true);
        expect(facade.showContextPanel()).toBe(false);
        expect(facade.hasContextPanelContent()).toBe(false);
        expect(facade.headerSidebarToggle()).toBeNull();
    });

    it('disables the programme guide command while the header action reports disabled', async () => {
        const headerContext = TestBed.inject(WorkspaceHeaderContextService);

        activePlaylistSignal.set({
            _id: 'pl-m3u',
            title: 'Playlist M3U',
            count: 10,
            importDate: '2026-04-22T10:00:00.000Z',
            autoRefresh: false,
        });
        facade.currentUrl.set('/workspace/playlists/pl-m3u/groups');
        const guideCommandEnabled = async () =>
            (await facade.loadCommandPaletteCommands()).find(
                (command) => command.id === 'm3u-epg-guide'
            )?.enabled;
        const registerGuideAction = (disabled: () => boolean) =>
            headerContext.setAction({
                id: 'm3u-epg-guide',
                icon: 'grid_view',
                tooltipKey: 'TOP_MENU.OPEN_EPG_GUIDE',
                ariaLabelKey: 'TOP_MENU.OPEN_EPG_GUIDE',
                disabled,
                palette: { labelKey: 'TOP_MENU.OPEN_EPG_GUIDE' },
                run: jest.fn(),
            });

        registerGuideAction(() => true);
        expect(await guideCommandEnabled()).toBe(false);

        registerGuideAction(() => false);
        expect(await guideCommandEnabled()).toBe(true);
    });

    it('opens the Xtream account dialog with credentials and session counts for the active playlist', () => {
        activePlaylistSignal.set({
            _id: 'pl-xtream',
            title: 'Xtream One',
            count: 42,
            importDate: '2026-04-22T10:00:00.000Z',
            autoRefresh: false,
            serverUrl: 'https://provider.example.test',
            username: 'demo',
            password: 'secret',
        } as PlaylistSignalMeta);

        facade.openAccountInfo();

        expect(workspaceActions.openAccountInfo).toHaveBeenCalledWith({
            vodStreamsCount: 1,
            liveStreamsCount: 1,
            seriesCount: 1,
            playlist: expect.objectContaining({
                id: 'pl-xtream',
                serverUrl: 'https://provider.example.test',
                username: 'demo',
                password: 'secret',
            }),
        });
        expect(workspaceActions.openStalkerAccountInfo).not.toHaveBeenCalled();
    });

    it('opens the Stalker account dialog for an active stalker playlist', () => {
        const stalkerPlaylist = {
            _id: 'pl-stalker',
            title: 'Stalker Portal',
            count: 0,
            importDate: '2026-04-22T10:00:00.000Z',
            autoRefresh: false,
            macAddress: '00:1A:79:00:00:01',
            portalUrl: 'http://portal.example/portal.php',
        } as PlaylistSignalMeta;
        activePlaylistSignal.set(stalkerPlaylist);

        expect(facade.canOpenAccountInfo()).toBe(true);

        facade.openAccountInfo();

        expect(workspaceActions.openStalkerAccountInfo).toHaveBeenCalledWith({
            playlist: stalkerPlaylist,
        });
        expect(workspaceActions.openAccountInfo).not.toHaveBeenCalled();
    });

    it('opens the account dialog for a non-active playlist without session counts', () => {
        activePlaylistSignal.set(null);
        const otherXtream = {
            _id: 'pl-other',
            title: 'Other Xtream',
            count: 5,
            importDate: '2026-04-22T10:00:00.000Z',
            autoRefresh: false,
            serverUrl: 'https://other.example.test',
            username: 'user2',
            password: 'pass2',
        } as PlaylistSignalMeta;

        facade.openAccountInfoFor(otherXtream);

        expect(workspaceActions.openAccountInfo).toHaveBeenCalledWith({
            playlist: expect.objectContaining({ id: 'pl-other' }),
        });
    });

    it('offers the account-info command with a Stalker description on stalker routes', async () => {
        activePlaylistSignal.set({
            _id: 'pl-stalker',
            title: 'Stalker Portal',
            count: 0,
            importDate: '2026-04-22T10:00:00.000Z',
            autoRefresh: false,
            macAddress: '00:1A:79:00:00:01',
            portalUrl: 'http://portal.example/portal.php',
        } as PlaylistSignalMeta);
        facade.currentUrl.set('/workspace/stalker/pl-stalker/itv');

        const accountCommand = (await facade.loadCommandPaletteCommands()).find(
            (command) => command.id === 'account-info'
        );

        expect(accountCommand).toBeDefined();
        // TranslateModule.forRoot() has no catalog, so the resolved
        // description is the raw key — which is exactly what we assert.
        expect(accountCommand?.description).toBe(
            'WORKSPACE.SHELL.COMMANDS.ACCOUNT_INFO_DESCRIPTION_STALKER'
        );
    });

    it('places registered current-view commands ahead of globals on global favorites routes', async () => {
        const viewCommands = TestBed.inject(WorkspaceViewCommandService);
        const clearCurrent = jest.fn();
        const unregister = viewCommands.registerCommand({
            id: 'clear-current-favorites',
            group: 'view',
            icon: 'delete_sweep',
            labelKey: 'WORKSPACE.SHELL.CLEAR_FAVORITES_TYPE',
            labelParams: () => ({ type: 'Live TV' }),
            descriptionKey:
                'WORKSPACE.SHELL.COMMANDS.CLEAR_CURRENT_VIEW_DESCRIPTION',
            descriptionParams: () => ({ type: 'Live TV' }),
            priority: 10,
            run: clearCurrent,
        });

        facade.currentUrl.set('/workspace/global-favorites');

        const commands = await facade.loadCommandPaletteCommands();

        expect(commands[0]?.id).toBe('clear-current-favorites');
        expect(commands[0]?.group).toBe('view');
        expect(
            commands.some((command) => command.id === 'playlist-search')
        ).toBe(false);

        unregister();
    });

    it('opens the command palette on Ctrl/Cmd+K only while the context drawer is closed', async () => {
        const dialog = TestBed.inject(MatDialog) as unknown as {
            open: jest.Mock;
        };
        dialog.open.mockReturnValue({
            afterClosed: () => of(undefined),
        });

        // While the phone drawer is modal, Ctrl/Cmd+K must not stack a
        // second focus-trapped surface on top of it.
        contextDrawer.isOpen.mockReturnValue(true);
        document.dispatchEvent(
            new KeyboardEvent('keydown', { key: 'k', metaKey: true })
        );
        await new Promise((resolve) => setTimeout(resolve));
        expect(dialog.open).not.toHaveBeenCalled();

        contextDrawer.isOpen.mockReturnValue(false);
        document.dispatchEvent(
            new KeyboardEvent('keydown', { key: 'k', metaKey: true })
        );
        await new Promise((resolve) => setTimeout(resolve));
        expect(dialog.open).toHaveBeenCalledTimes(1);
    });

    it('opens the playlist switcher on Ctrl/Cmd+P when one is on screen', () => {
        const switcher = TestBed.inject(PlaylistSwitcherOpenService);
        const opened = jest.fn();
        const subscription = switcher.openRequests.subscribe(opened);
        const press = () => {
            const event = new KeyboardEvent('keydown', {
                key: 'p',
                ctrlKey: true,
                cancelable: true,
            });
            document.dispatchEvent(event);
            return event;
        };

        // Settings hides the switcher: the key keeps its default there.
        expect(press().defaultPrevented).toBe(false);
        expect(opened).not.toHaveBeenCalled();

        const unregister = switcher.register();
        expect(press().defaultPrevented).toBe(true);
        expect(opened).toHaveBeenCalledTimes(1);

        // An open dialog keeps the key and the focus.
        const dialogs = (
            TestBed.inject(MatDialog) as unknown as {
                openDialogs: unknown[];
            }
        ).openDialogs;
        dialogs.push({});
        expect(press().defaultPrevented).toBe(false);
        expect(opened).toHaveBeenCalledTimes(1);
        dialogs.length = 0;

        unregister();
        subscription.unsubscribe();
    });

    it('records the executed command id after the palette closes with a selection', async () => {
        const dialog = TestBed.inject(MatDialog) as unknown as {
            open: jest.Mock;
        };
        dialog.open.mockReturnValueOnce({
            afterClosed: () => of({ commandId: 'open-settings', query: '' }),
        });

        await facade.openCommandPalette();

        expect(recentCommands.record).toHaveBeenCalledWith('open-settings');
    });

    it('delegates failed external-session dismissal without closing a player', () => {
        const externalPlayback = TestBed.inject(PORTAL_EXTERNAL_PLAYBACK);

        facade.dismissActiveExternalSession();

        expect(externalPlayback.dismissActiveSession).toHaveBeenCalledTimes(1);
        expect(externalPlayback.closeSession).not.toHaveBeenCalled();
    });

    it('handles a rejected external-session close', async () => {
        const externalPlayback = TestBed.inject(PORTAL_EXTERNAL_PLAYBACK);
        const closeSession = externalPlayback.closeSession as jest.Mock;
        closeSession.mockRejectedValueOnce(new Error('close failed'));

        facade.closeActiveExternalSession();
        await Promise.resolve();

        expect(closeSession).toHaveBeenCalledTimes(1);
    });

    it('waits for embedded MPV support preload before opening the palette', async () => {
        const dialog = TestBed.inject(MatDialog) as unknown as {
            open: jest.Mock;
        };
        let resolveSupport!: () => void;
        playerCommands.ensureEmbeddedMpvSupportLoaded.mockReturnValueOnce(
            new Promise<void>((resolve) => {
                resolveSupport = resolve;
            })
        );

        const opening = facade.openCommandPalette();
        await new Promise((resolve) => setTimeout(resolve));

        expect(dialog.open).not.toHaveBeenCalled();

        resolveSupport();
        await opening;

        expect(dialog.open).toHaveBeenCalledTimes(1);
    });

    it('does not record when the palette closes without a selection', async () => {
        const dialog = TestBed.inject(MatDialog) as unknown as {
            open: jest.Mock;
        };
        dialog.open.mockReturnValueOnce({
            afterClosed: () => of(undefined),
        });

        await facade.openCommandPalette();

        expect(recentCommands.record).not.toHaveBeenCalled();
    });

    it('does not prune recent ids whose commands are temporarily invisible (e.g. on the same route)', async () => {
        const dialog = TestBed.inject(MatDialog) as unknown as {
            open: jest.Mock;
        };
        dialog.open.mockReturnValueOnce({
            afterClosed: () => of(undefined),
        });

        await facade.openCommandPalette();

        expect(recentCommands.prune).not.toHaveBeenCalled();
    });
});
