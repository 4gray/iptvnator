import {
    computed,
    DestroyRef,
    inject,
    Injectable,
    Injector,
} from '@angular/core';
import { MatDialog } from '@angular/material/dialog';
import { Router } from '@angular/router';
import { TranslateService } from '@ngx-translate/core';
import { WorkspaceBackNavigationService } from '@iptvnator/portal/shared/data-access';
import {
    PORTAL_EXTERNAL_PLAYBACK,
    WorkspaceHeaderContextService,
    WorkspaceResolvedCommandItem,
} from '@iptvnator/portal/shared/util';
import {
    ParentalLockService,
    RuntimeCapabilitiesService,
    SettingsStore,
} from '@iptvnator/services';
import { DownloadsService } from '@iptvnator/services/downloads';
import {
    CommandBuilderActions,
    CommandBuilderContext,
} from './helpers/workspace-shell-command-builders';
import { PlaylistMeta } from '@iptvnator/shared/interfaces';
import type { CatalogSyncAction } from '@iptvnator/ui/components';
import { isWorkspaceGlobalSearchablePlaylist } from './helpers/workspace-shell-searchable-playlists';
import { WorkspaceShellCommandPaletteService } from './workspace-shell-command-palette.service';
import { WorkspaceShellHeaderService } from './workspace-shell-header.service';
import { WorkspaceShellRouteStateService } from './workspace-shell-route-state.service';
import { WorkspaceShellSearchService } from './workspace-shell-search.service';
import { WorkspaceShellCatalogSyncService } from './workspace-shell-catalog-sync.service';
import { WorkspaceShellXtreamImportService } from './workspace-shell-xtream-import.service';
import { WorkspaceShellContextDrawerService } from '@iptvnator/workspace/shell/util';
import { WorkspaceKeyboardShortcutsService } from '../../workspace-keyboard-shortcuts/workspace-keyboard-shortcuts.service';
import { PlaylistSwitcherOpenService } from '@iptvnator/playlist/shared/ui';

@Injectable()
export class WorkspaceShellFacade {
    private readonly router = inject(Router);
    private readonly destroyRef = inject(DestroyRef);
    readonly externalPlayback = inject(PORTAL_EXTERNAL_PLAYBACK);
    private readonly settingsStore = inject(SettingsStore);
    private readonly translate = inject(TranslateService);
    private readonly commandPalette = inject(
        WorkspaceShellCommandPaletteService
    );
    private readonly runtime = inject(RuntimeCapabilitiesService);
    private readonly downloadsService = inject(DownloadsService);
    private readonly parentalLock = inject(ParentalLockService);
    private readonly routeState = inject(WorkspaceShellRouteStateService);
    private readonly search = inject(WorkspaceShellSearchService);
    private readonly header = inject(WorkspaceShellHeaderService);
    private readonly xtreamImport = inject(WorkspaceShellXtreamImportService);
    private readonly catalogSync = inject(WorkspaceShellCatalogSyncService);
    readonly headerContext = inject(WorkspaceHeaderContextService);
    private readonly backNavigation = inject(WorkspaceBackNavigationService);
    // Resolved on use: the shortcuts service is the shell's sibling provider.
    private readonly injector = inject(Injector);

    // Root-provided; optional keeps standalone unit tests light. While the phone context drawer is modal, opening the command
    // palette over it would stack two competing focus-trapped surfaces.
    private readonly contextDrawer = inject(
        WorkspaceShellContextDrawerService,
        {
            optional: true,
        }
    );
    private readonly playlistSwitcher = inject(PlaylistSwitcherOpenService);
    private readonly dialog = inject(MatDialog);
    private readonly onDocumentKeydown = (event: KeyboardEvent): void => {
        if (!(event.ctrlKey || event.metaKey)) {
            return;
        }

        if (this.contextDrawer?.isOpen()) {
            return;
        }

        const key = event.key.toLowerCase();
        if (key === 'k') {
            event.preventDefault();
            void this.openCommandPalette();
        } else if (
            key === 'p' &&
            !event.shiftKey &&
            !event.altKey &&
            this.playlistSwitcher.available &&
            // An open dialog keeps the focus: the switcher would take it out
            // of the dialog, and give it back to the toolbar behind it.
            this.dialog.openDialogs.length === 0
        ) {
            // ⌘K stays the command palette; ⌘P is the playlist switcher (and
            // no longer prints the page in the browser build).
            event.preventDefault();
            this.playlistSwitcher.request();
        }
    };

    readonly activePlaylist = this.routeState.activePlaylist;
    readonly playlists = this.routeState.playlists;
    readonly playlistTitle = this.header.playlistTitle;
    readonly hasNoPlaylists = this.routeState.hasNoPlaylists;
    readonly searchQuery = this.search.searchQuery;
    readonly appliedSearchQuery = this.search.appliedSearchQuery;
    readonly currentUrl = this.routeState.currentUrl;
    readonly currentRoute = this.routeState.currentRoute;
    readonly showDashboard = this.routeState.showDashboard;
    readonly backTarget = this.backNavigation.target;
    readonly currentContext = this.routeState.currentContext;
    readonly currentSection = this.routeState.currentSection;
    readonly workspaceLinks = this.routeState.workspaceLinks;
    readonly isDashboardRoute = this.routeState.isDashboardRoute;
    readonly isSourcesRoute = this.routeState.isSourcesRoute;
    readonly isSettingsRoute = this.routeState.isSettingsRoute;
    readonly isLibraryRoute = this.routeState.isLibraryRoute;
    readonly isGlobalDownloadsRoute = this.routeState.isGlobalDownloadsRoute;
    readonly railContext = this.routeState.railContext;
    readonly externalPlaybackSession = this.externalPlayback.visibleSession;
    readonly canRequestExternalNext = computed(
        () => this.externalPlayback.canRequestNextEpisode?.() ?? false
    );
    readonly canRequestExternalPrevious = computed(
        () => this.externalPlayback.canRequestPreviousEpisode?.() ?? false
    );
    readonly showExternalPlaybackBar = computed(
        () => this.settingsStore.showExternalPlaybackBar?.() ?? true
    );
    readonly dashboardXtreamContext = this.routeState.dashboardXtreamContext;
    readonly contextPanel = this.routeState.contextPanel;
    readonly showContextPanel = computed(
        () =>
            this.routeState.showContextPanel() &&
            !this.header.headerShortcut()?.hidesContextPanel?.() &&
            !this.header.isCategoryColumnHidden()
    );
    readonly hasContextPanelContent = computed(
        () =>
            this.routeState.hasContextPanelContent() &&
            !this.header.headerShortcut()?.hidesContextPanel?.() &&
            !this.header.isCategoryColumnHidden()
    );
    readonly isContextPanelFrozen = this.header.isCategoryColumnFrozen;
    readonly contextDrawerLabelKeys = this.routeState.contextDrawerLabelKeys;
    readonly showXtreamImportOverlay =
        this.xtreamImport.showXtreamImportOverlay;
    readonly catalogSyncView = this.catalogSync.view;
    readonly searchCapability = this.search.searchCapability;
    readonly canUseSearch = this.search.canUseSearch;
    readonly searchPlaceholder = this.search.searchPlaceholder;
    readonly searchScopeLabel = this.search.searchScopeLabel;
    readonly searchStatusLabel = this.search.searchStatusLabel;
    readonly canClearCategoryScope = this.search.canClearCategoryScope;
    readonly railProviderClass = this.routeState.railProviderClass;
    readonly parentalLockState = computed<'off' | 'locked' | 'unlocked'>(() => {
        if (!this.parentalLock.enabled()) {
            return 'off';
        }
        return this.parentalLock.unlocked() ? 'unlocked' : 'locked';
    });
    readonly primaryContextLinks = this.routeState.primaryContextLinks;
    readonly secondaryContextLinks = this.routeState.secondaryContextLinks;
    readonly isDownloadsView = this.routeState.isDownloadsView;
    readonly headerShortcut = this.header.headerShortcut;
    readonly canOpenPlaylistInfo = this.header.canOpenPlaylistInfo;
    readonly canOpenAccountInfo = this.header.canOpenAccountInfo;
    readonly canRefreshPlaylist = this.header.canRefreshPlaylist;
    readonly headerSidebarToggle = this.header.headerSidebarToggle;
    readonly playlistSubtitle = this.header.playlistSubtitle;
    readonly activeDownloadsCount = computed(() =>
        this.supportsDownloads ? this.downloadsService.activeCount() : 0
    );
    readonly hasActiveDownloads = computed(
        () => this.activeDownloadsCount() > 0
    );

    constructor() {
        this.destroyRef.onDestroy(() => {
            document.removeEventListener('keydown', this.onDocumentKeydown);
        });

        document.addEventListener('keydown', this.onDocumentKeydown);
    }

    get isElectron(): boolean {
        return this.runtime.isElectron;
    }

    get isMacOS(): boolean {
        return this.runtime.isMacOS;
    }

    get supportsDownloads(): boolean {
        return this.runtime.supportsDownloads;
    }

    closeActiveExternalSession(): void {
        void this.externalPlayback
            .closeSession(this.externalPlayback.activeSession(), true)
            .catch(() => undefined);
    }

    requestExternalPrevious(): void {
        this.externalPlayback.requestPreviousEpisode?.();
    }

    requestExternalNext(): void {
        this.externalPlayback.requestNextEpisode?.();
    }

    dismissActiveExternalSession(): void {
        this.externalPlayback.dismissActiveSession();
    }

    openActiveExternalSessionTarget(): void {
        const playlistId =
            this.externalPlaybackSession()?.contentInfo?.playlistId;
        if (!playlistId) return;

        const playlist = this.playlists().find((p) => p._id === playlistId);
        if (!playlist) return;

        if (playlist.serverUrl) {
            void this.router.navigate(['/workspace', 'xtreams', playlistId]);
        } else if (playlist.macAddress) {
            void this.router.navigate(['/workspace', 'stalker', playlistId]);
        } else {
            void this.router.navigate(['/workspace', 'playlists', playlistId]);
        }
    }

    onSearchInput(value: string): void {
        this.search.onSearchInput(value);
    }

    onSearchEnter(value: string): void {
        this.search.onSearchEnter(value);
    }

    openAddPlaylistDialog(): void {
        this.header.openAddPlaylistDialog();
    }

    openCommandPalette(): Promise<void> {
        return this.commandPalette.openCommandPalette(() =>
            this.contextDrawer?.isOpen()
                ? null
                : {
                      ctx: this.makeCommandBuilderContext(),
                      query: this.searchQuery(),
                  }
        );
    }

    /** The commands the palette would show now. */
    loadCommandPaletteCommands(): Promise<WorkspaceResolvedCommandItem[]> {
        return this.commandPalette.buildPaletteCommands(
            this.makeCommandBuilderContext()
        );
    }

    toggleLiveSidebar(): void {
        this.header.toggleLiveSidebar();
    }

    goBack(): void {
        this.backNavigation.goBack();
    }

    clearCategoryScope(): void {
        this.search.clearCategoryScope();
    }

    navigateToGlobalFavorites(): void {
        this.header.navigateToGlobalFavorites();
    }

    runCatalogSyncAction(action?: CatalogSyncAction): void {
        this.catalogSync.runAction(action);
    }

    openDownloadsShortcut(): void {
        this.header.openDownloadsShortcut();
    }

    runHeaderShortcut(): void {
        this.header.runHeaderShortcut();
    }

    openGlobalSearch(initialQuery = ''): void {
        this.header.openGlobalSearch(initialQuery);
    }

    openGlobalRecent(): void {
        this.header.openGlobalRecent();
    }

    openPlaylistInfo(): void {
        this.header.openPlaylistInfo();
    }

    openAccountInfo(): void {
        this.header.openAccountInfo();
    }

    openAccountInfoFor(playlist: PlaylistMeta): void {
        this.header.openAccountInfoFor(playlist);
    }

    refreshCurrentPlaylist(): void {
        this.header.refreshCurrentPlaylist();
    }

    toggleParentalLock(): void {
        if (this.parentalLock.unlocked()) {
            this.parentalLock.lock();
            return;
        }
        void this.parentalLock.requestUnlock();
    }

    private makeCommandBuilderContext(): CommandBuilderContext {
        return {
            route: this.currentRoute(),
            context: this.currentContext(),
            section: this.currentSection(),
            hasActivePlaylist: !!this.activePlaylist(),
            hasSearchablePlaylists: this.playlists().some((playlist) =>
                isWorkspaceGlobalSearchablePlaylist(
                    playlist,
                    this.runtime.supportsXtreamSqliteDataSource
                )
            ),
            canRefreshPlaylist: this.canRefreshPlaylist(),
            supportsDownloads: this.supportsDownloads,
            showDashboard: this.showDashboard(),
            parentalLockState: this.parentalLockState(),
            translate: (key, params) => this.translateText(key, params),
            router: this.router,
            actions: this.commandBuilderActions,
        };
    }

    private readonly commandBuilderActions: CommandBuilderActions = {
        openPlaylistSearch: (query) =>
            this.search.openPlaylistSearchFromPalette(query),
        refreshCurrentPlaylist: () => this.refreshCurrentPlaylist(),
        openPlaylistInfo: () => this.openPlaylistInfo(),
        openChannelEditor: () => this.header.openChannelEditor(),
        openAccountInfo: () => this.openAccountInfo(),
        openGlobalSearch: (query) => this.openGlobalSearch(query),
        navigateToGlobalFavorites: () => this.navigateToGlobalFavorites(),
        openGlobalRecent: () => this.openGlobalRecent(),
        openDownloadsShortcut: () => this.openDownloadsShortcut(),
        openAddPlaylistDialog: (kind) =>
            this.header.openAddPlaylistDialog(kind),
        lockParentalLock: () => this.parentalLock.lock(),
        unlockParentalLock: () => {
            void this.parentalLock.requestUnlock();
        },
        openKeyboardShortcuts: () =>
            this.injector
                .get(WorkspaceKeyboardShortcutsService)
                .openShortcutsDialog(),
    };

    private translateText(
        key: string,
        params?: Record<string, string | number>
    ): string {
        return this.translate.instant(key, params);
    }
}
