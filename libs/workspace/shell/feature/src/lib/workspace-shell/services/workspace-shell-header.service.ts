import { computed, inject, Injectable } from '@angular/core';
import { MatDialog } from '@angular/material/dialog';
import { Router } from '@angular/router';
import { TranslateService } from '@ngx-translate/core';
import { injectTranslationTick } from '@iptvnator/services/translation-tick';
import {
    openPlaylistInfoDialog,
    PlaylistRefreshActionService,
} from '@iptvnator/playlist/shared/ui';
import {
    CatalogCategoriesFoldService,
    LIVE_CATEGORY_SECTIONS,
    LiveLayoutSidebarStateService,
    resolveRouteLiveSidebarSurface,
    WorkspaceHeaderAction,
    WorkspaceHeaderContextService,
} from '@iptvnator/portal/shared/util';
import {
    isStalkerAccountPlaylist,
    isXtreamAccountPlaylist,
    PlaylistMeta,
} from '@iptvnator/shared/interfaces';
import {
    WorkspaceAccountInfoData,
    WORKSPACE_SHELL_ACTIONS,
} from '@iptvnator/workspace/shell/util';
import { WorkspaceHeaderSidebarToggle } from './helpers/workspace-shell-constants';
import { WorkspaceShellRouteStateService } from './workspace-shell-route-state.service';
import { WorkspacePortalStoresService } from './portal-stores/workspace-portal-stores.service';

@Injectable()
export class WorkspaceShellHeaderService {
    private readonly router = inject(Router);
    private readonly portalStores = inject(WorkspacePortalStoresService);
    private readonly workspaceActions = inject(WORKSPACE_SHELL_ACTIONS);
    private readonly translate = inject(TranslateService);
    private readonly dialog = inject(MatDialog);
    private readonly routeState = inject(WorkspaceShellRouteStateService);
    private readonly headerContext = inject(WorkspaceHeaderContextService);
    private readonly playlistRefreshAction = inject(
        PlaylistRefreshActionService
    );
    private readonly liveSidebar = inject(LiveLayoutSidebarStateService);
    private readonly catalogCategoriesFold = inject(
        CatalogCategoriesFoldService
    );

    private readonly languageTick = injectTranslationTick();

    readonly playlistTitle = computed(() => {
        const playlist = this.routeState.activePlaylist();

        return (
            playlist?.title ||
            playlist?.filename ||
            playlist?.url ||
            playlist?.portalUrl ||
            'Untitled playlist'
        );
    });
    readonly headerShortcut = computed<WorkspaceHeaderAction | null>(() => {
        const context = this.routeState.currentContext();
        const action = this.headerContext.action();

        if (!action || !context) {
            return null;
        }
        const owner = action.owner;
        if (!owner) return context.provider === 'playlists' ? action : null;
        return owner.provider === context.provider &&
            owner.playlistId === context.playlistId &&
            owner.section === this.routeState.currentSection()
            ? action
            : null;
    });
    /**
     * The live rail of the current route, when the route renders one itself.
     * The header toggle needs a rail that exists in both states; collection
     * pages keep their own toggle beside the live/movies/series switch.
     */
    /**
     * A failing Xtream source fills the content area with the signal
     * screen; the category column has nothing to offer, so it goes away
     * (icon rail and header stay).
     */
    readonly isSourceSignalBlocked = computed(
        () =>
            this.routeState.currentContext()?.provider === 'xtreams' &&
            this.routeState.contextPanel() === 'category' &&
            (this.portalStores.xtream()?.isSourceSignalBlocked() ?? false)
    );
    /**
     * A refresh replaces the saved catalog: preparation deletes it, and
     * the re-import keeps every section closed until the parked user data
     * is replayed. For that whole time the category column is frozen
     * (dimmed, inert). It keeps its place: hiding it for a preparation that
     * often lasts under a second shifted the whole content pane twice.
     */
    readonly isCategoryColumnFrozen = computed(() => {
        const context = this.routeState.currentContext();
        if (
            context?.provider !== 'xtreams' ||
            this.routeState.contextPanel() !== 'category'
        ) {
            return false;
        }
        const store = this.portalStores.xtream();
        return (
            this.playlistRefreshAction.refreshPreparation()?.playlistId ===
                context.playlistId ||
            (store?.playlistId() === context.playlistId &&
                store.isAwaitingRestoreImport())
        );
    });
    readonly isCategoryColumnHidden = this.isSourceSignalBlocked;
    private readonly liveSidebarSurface = computed(() =>
        resolveRouteLiveSidebarSurface(
            this.routeState.currentContext()?.provider,
            this.routeState.currentSection()
        )
    );
    readonly headerSidebarToggle =
        computed<WorkspaceHeaderSidebarToggle | null>(() => {
            this.languageTick();

            if (this.headerShortcut()?.hidesContextPanel?.()) return null;
            if (this.isCategoryColumnHidden()) return null;

            const surface = this.liveSidebarSurface();
            if (!surface) {
                return null;
            }

            const collapsed = this.liveSidebar.isCollapsedFor(surface)();
            return {
                expanded: !collapsed,
                tooltip: this.translateText('LAYOUT.TOGGLE_SIDEBAR_TOOLTIP'),
                ariaLabel: this.translateText(
                    collapsed
                        ? 'LAYOUT.SHOW_CHANNELS_LIST'
                        : 'LAYOUT.HIDE_CHANNELS_LIST'
                ),
            };
        });
    /**
     * A movie or series page whose categories rail is folded (by a small
     * window or by choice) and that shows no title dropdown to open it
     * from: a title's details. The shell then renders the restore handle.
     */
    readonly showCatalogRailRestore = computed(() => {
        const section = this.routeState.currentSection();
        return (
            this.routeState.contextPanel() === 'category' &&
            section !== null &&
            !LIVE_CATEGORY_SECTIONS.has(section) &&
            !this.isCategoryColumnHidden() &&
            this.catalogCategoriesFold.folded() &&
            !this.catalogCategoriesFold.hasDropdownHost()
        );
    });
    showCatalogRail(): void {
        this.catalogCategoriesFold.show();
    }
    readonly canOpenPlaylistInfo = computed(() =>
        Boolean(this.routeState.activePlaylist())
    );
    readonly canOpenAccountInfo = computed(() => {
        const playlist = this.routeState.activePlaylist();
        return Boolean(
            playlist &&
            (isXtreamAccountPlaylist(playlist) ||
                isStalkerAccountPlaylist(playlist))
        );
    });
    readonly canRefreshPlaylist = computed(() =>
        this.playlistRefreshAction.canRefresh(this.routeState.activePlaylist())
    );
    readonly playlistSubtitle = computed(() => {
        this.languageTick();

        const active = this.routeState.activePlaylist();
        if (active?.serverUrl) {
            return this.translateText('WORKSPACE.SHELL.XTREAM_CODE');
        }
        if (active?.macAddress) {
            return this.translateText('WORKSPACE.SHELL.STALKER_PORTAL');
        }
        if (active?.count) {
            return this.translateText('WORKSPACE.SHELL.CHANNELS_COUNT', {
                count: active.count,
            });
        }

        const sourcesCount = this.routeState.playlists().length;
        if (sourcesCount === 0) {
            return this.translateText('WORKSPACE.SHELL.NO_SOURCES_AVAILABLE');
        }
        if (sourcesCount === 1) {
            return this.translateText('WORKSPACE.SHELL.ONE_SOURCE_AVAILABLE');
        }
        return this.translateText('WORKSPACE.SHELL.SOURCES_AVAILABLE', {
            count: sourcesCount,
        });
    });

    openAddPlaylistDialog(kind?: 'url' | 'stalker' | 'xtream'): void {
        if (kind) {
            this.workspaceActions.openAddPlaylistDialog(kind);
            return;
        }

        this.workspaceActions.openAddPlaylistDialog();
    }

    openGlobalSearch(initialQuery = ''): void {
        this.workspaceActions.openGlobalSearch(initialQuery);
    }

    openGlobalRecent(): void {
        this.workspaceActions.openGlobalRecent();
    }

    toggleLiveSidebar(): void {
        const surface = this.liveSidebarSurface();
        if (surface) {
            this.liveSidebar.toggle(surface);
        }
    }

    navigateToGlobalFavorites(): void {
        void this.router.navigate(['/workspace/global-favorites']);
    }

    openDownloadsShortcut(): void {
        void this.router.navigate(['/workspace/downloads']);
    }

    runHeaderShortcut(): void {
        this.headerShortcut()?.run();
    }

    openPlaylistInfo(): void {
        const playlist = this.routeState.activePlaylist();
        if (!playlist) {
            return;
        }

        void openPlaylistInfoDialog(this.dialog, playlist);
    }

    openChannelEditor(): void {
        const playlist = this.routeState.activePlaylist();
        if (!playlist) {
            return;
        }

        void this.router.navigate([
            '/workspace',
            'sources',
            playlist._id,
            'channels',
        ]);
    }

    openAccountInfo(): void {
        const playlist = this.routeState.activePlaylist();
        if (!playlist) {
            return;
        }

        this.openAccountInfoFor(playlist);
    }

    /**
     * Opens the matching account-info dialog for any portal playlist —
     * the active one (header button, command palette) or a specific row
     * (playlist switcher item menu).
     */
    openAccountInfoFor(playlist: PlaylistMeta): void {
        if (isXtreamAccountPlaylist(playlist)) {
            const isActivePlaylist =
                this.routeState.activePlaylist()?._id === playlist._id;
            // The active Xtream playlist's route has loaded the store.
            const xtreamStore = isActivePlaylist
                ? this.portalStores.xtream()
                : null;
            const data: WorkspaceAccountInfoData = {
                // Stream counts describe the loaded portal session, so they
                // only apply when the dialog targets the active playlist.
                ...(xtreamStore
                    ? {
                          vodStreamsCount: xtreamStore.vodStreams().length,
                          liveStreamsCount: xtreamStore.liveStreams().length,
                          seriesCount: xtreamStore.serialStreams().length,
                      }
                    : {}),
                playlist: {
                    id: playlist._id,
                    name: playlist.title,
                    title: playlist.title,
                    serverUrl: playlist.serverUrl,
                    username: playlist.username,
                    password: playlist.password,
                    userAgent: playlist.userAgent?.trim() || undefined,
                },
            };
            this.workspaceActions.openAccountInfo(data);
            return;
        }

        if (isStalkerAccountPlaylist(playlist)) {
            this.workspaceActions.openStalkerAccountInfo({ playlist });
        }
    }

    refreshCurrentPlaylist(): void {
        const playlist = this.routeState.activePlaylist();

        if (!playlist || !this.canRefreshPlaylist()) {
            return;
        }

        this.playlistRefreshAction.refresh(playlist);
    }

    private translateText(
        key: string,
        params?: Record<string, string | number>
    ): string {
        return this.translate.instant(key, params);
    }
}
