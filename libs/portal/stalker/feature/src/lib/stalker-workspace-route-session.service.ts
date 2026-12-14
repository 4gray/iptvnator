import {
    DestroyRef,
    ENVIRONMENT_INITIALIZER,
    effect,
    inject,
    Injectable,
    Provider,
    signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
    NavigationCancel,
    NavigationEnd,
    NavigationError,
    NavigationStart,
    Router,
} from '@angular/router';
import { filter, firstValueFrom } from 'rxjs';
import { PlaylistContextFacade } from '@iptvnator/playlist/shared/util';
import { PortalRailSection } from '@iptvnator/portal/shared/util';
import { StalkerContentType } from '@iptvnator/portal/stalker/data-access';
import { StalkerStore } from '@iptvnator/portal/stalker/data-access/store';
import { PlaylistsService } from '@iptvnator/services';
import { SourceSyncService } from '@iptvnator/services/source-sync';
import {
    PlaylistMeta,
    toParentalLockStalkerCategoryType,
} from '@iptvnator/shared/interfaces';
import { SOURCE_CONNECTION_FIELDS } from '@iptvnator/shared/interfaces/source-definition';

@Injectable()
export class StalkerWorkspaceRouteSession {
    private readonly destroyRef = inject(DestroyRef);
    private readonly playlistContext = inject(PlaylistContextFacade);
    private readonly playlistsService = inject(PlaylistsService);
    private readonly router = inject(Router);
    private readonly stalkerStore = inject(StalkerStore);
    private readonly sourceSync = inject(SourceSyncService);

    private currentPlaylistId: string | null = null;
    private targetPlaylistId: string | null = null;
    private readonly currentSection = signal<PortalRailSection | null>(null);
    private readonly synced = signal(false);

    /**
     * Arrivals are applied one at a time, and only the newest one publishes
     * readiness. Both halves are load-bearing: the constructor starts a sync
     * before the first `NavigationEnd` starts another, so two can be in
     * flight at once, and the playlist id is claimed only once the store
     * actually holds that row — otherwise the second sync saw the id already
     * claimed, skipped the bootstrap, and reported ready while the first was
     * still awaiting `setCurrentPlaylist()`, leaving the auto-open handoff to
     * resolve and play against the PREVIOUS portal's row.
     */
    private syncGeneration = 0;
    private pendingSync: Promise<void> = Promise.resolve();
    /**
     * False while this session is applying the route to the store. Its sync
     * resets the selected category and item (and, on a section change, the
     * search) before awaiting the playlist, and the store keeps the previous
     * portal's playlist and cache across a revisit — so anything that acts on
     * store state for an arrival (the live auto-open handoff) must wait, or
     * its selection is wiped a tick later.
     */
    readonly isReady = this.synced.asReadonly();

    constructor() {
        effect(() => {
            if (!this.isReady()) return;
            const playlist = this.playlistContext.activePlaylist();
            if (
                !playlist ||
                this.stalkerStore.currentPlaylist()?._id !== playlist._id
            )
                return;
            const hidden = playlist.hiddenStalkerCategories;
            this.stalkerStore.setCategoryVisibility(playlist._id, hidden);
            const section = toParentalLockStalkerCategoryType(
                this.currentSection()
            );
            if (!section || !hidden?.[section]?.length) return;
            const selected = this.stalkerStore.selectedCategoryId();
            if (
                selected &&
                selected !== '*' &&
                hidden[section]?.includes(selected)
            )
                this.stalkerStore.setSelectedCategory('*');

            // Keep an open detail and its player mounted. Once it closes,
            // replace its now-hidden category URL with the section root.
            if (
                (section !== 'vod' && section !== 'series') ||
                this.stalkerStore.selectedItem()
            )
                return;
            let route = this.router.routerState.snapshot.root;
            while (route.firstChild) route = route.firstChild;
            const category = route.paramMap.get('categoryId');
            if (
                category &&
                category !== '*' &&
                hidden[section]?.includes(category)
            ) {
                void this.router.navigate(
                    ['/workspace', 'stalker', playlist._id, section],
                    {
                        replaceUrl: true,
                        queryParamsHandling: 'preserve',
                    }
                );
            }
        });
        this.sourceSync.changes
            .pipe(takeUntilDestroyed(this.destroyRef))
            .subscribe(() => {
                void this.syncRouteContext(true);
            });
        this.router.events
            .pipe(
                filter(
                    (event) =>
                        event instanceof NavigationStart ||
                        event instanceof NavigationEnd ||
                        event instanceof NavigationCancel ||
                        event instanceof NavigationError
                ),
                takeUntilDestroyed(this.destroyRef)
            )
            .subscribe((event) => {
                // Synchronous, and before the async sync: this session's
                // subscription is registered from an ENVIRONMENT_INITIALIZER
                // when the route injector is created, so it runs ahead of the
                // components that read `isReady`.
                this.synced.set(false);
                if (event instanceof NavigationStart) {
                    this.targetPlaylistId = null;
                    ++this.syncGeneration;
                    return;
                }
                void this.syncRouteContext();
            });

        void this.syncRouteContext();

        this.destroyRef.onDestroy(() => {
            this.stalkerStore.resetCategories();
            this.stalkerStore.setSelectedCategory(null);
            this.stalkerStore.clearSelectedItem();
        });
    }

    private syncRouteContext(refreshSharedSource = false): Promise<void> {
        const generation = ++this.syncGeneration;
        // Read the route SYNCHRONOUSLY: `syncFromUrl` publishes the active
        // playlist context, and deferring it onto the queue would leave every
        // consumer of that context a tick behind the navigation.
        const routeContext = this.playlistContext.syncFromUrl(this.router.url);
        this.targetPlaylistId =
            routeContext.provider === 'stalker'
                ? routeContext.playlistId
                : null;
        const run = async (): Promise<void> => {
            try {
                await this.applyRouteContext(
                    generation,
                    routeContext,
                    refreshSharedSource
                );
            } catch {
                // A failed bootstrap deliberately leaves readiness false: the
                // store may still hold the previous portal, and acting on that
                // is worse than not acting at all.
            }
        };

        this.pendingSync = this.pendingSync.then(run, run);

        return this.pendingSync;
    }

    private async applyRouteContext(
        generation: number,
        routeContext: ReturnType<PlaylistContextFacade['syncFromUrl']>,
        refreshSharedSource: boolean
    ): Promise<void> {
        const playlistId =
            routeContext.provider === 'stalker'
                ? routeContext.playlistId
                : null;

        if (
            !playlistId ||
            this.targetPlaylistId !== playlistId ||
            this.destroyRef.destroyed
        ) {
            return;
        }

        const refreshed = refreshSharedSource
            ? await firstValueFrom(
                  this.playlistsService.getPlaylistById(playlistId),
                  { defaultValue: null }
              )
            : null;
        if (this.targetPlaylistId !== playlistId || this.destroyRef.destroyed)
            return;
        if (refreshSharedSource && !refreshed) return;
        const current = this.stalkerStore.currentPlaylist();
        const connectionChanged =
            refreshed &&
            SOURCE_CONNECTION_FIELDS.some(
                (key) => current?.[key] !== refreshed[key]
            );
        if (
            this.currentPlaylistId !== playlistId ||
            current?._id !== playlistId ||
            connectionChanged
        ) {
            this.synced.set(false);
            // A handoff can install the destination in the store before this
            // session does; the categories it held are cleared all the same.
            const storeHeldDestination =
                this.stalkerStore.currentPlaylist()?._id === playlistId;
            this.stalkerStore.resetCategories();
            this.stalkerStore.setSelectedCategory(null);
            this.stalkerStore.clearSelectedItem();

            const playlist =
                refreshed ?? (await this.resolveStalkerPlaylist(playlistId));
            if (
                this.targetPlaylistId !== playlistId ||
                this.destroyRef.destroyed ||
                playlist?._id !== playlistId
            ) {
                return;
            }
            await this.stalkerStore.setCurrentPlaylist(playlist);
            this.currentPlaylistId = playlistId;
            // The owner did not change, so the category resource keeps its
            // params and would not reload the cleared categories by itself.
            if (storeHeldDestination) this.stalkerStore.reloadCategories();
        } else if (refreshed && current?.title !== refreshed.title) {
            await this.stalkerStore.setCurrentPlaylist({
                ...current,
                title: refreshed.title,
            });
        }

        if (generation !== this.syncGeneration || this.destroyRef.destroyed) {
            // A newer arrival is queued behind this one and owns readiness.
            return;
        }

        this.syncRouteState(routeContext.section);
        this.synced.set(true);
    }

    private syncRouteState(section: PortalRailSection | null): void {
        if (!section) {
            return;
        }

        const previousSection = this.currentSection();

        if (section !== previousSection) {
            this.currentSection.set(section);
        }

        if (
            section === 'vod' ||
            section === 'series' ||
            section === 'itv' ||
            section === 'radio'
        ) {
            this.stalkerStore.setSelectedContentType(
                section as StalkerContentType
            );
        }

        if (
            (section === 'itv' || section === 'radio') &&
            previousSection !== section
        ) {
            this.stalkerStore.setSelectedCategory(null);
            this.stalkerStore.clearSelectedItem();
            this.stalkerStore.setSearchPhrase('');
        }
    }

    private async resolveStalkerPlaylist(
        playlistId: string
    ): Promise<PlaylistMeta | undefined> {
        const activePlaylist = this.playlistContext.activePlaylist();

        if (this.hasExplicitStalkerPortalMode(playlistId, activePlaylist)) {
            return activePlaylist ?? undefined;
        }

        const storedPlaylist = await firstValueFrom(
            this.playlistsService.getPlaylistById(playlistId),
            { defaultValue: null }
        );

        return storedPlaylist?._id === playlistId
            ? storedPlaylist
            : activePlaylist?._id === playlistId
              ? activePlaylist
              : undefined;
    }

    private hasExplicitStalkerPortalMode(
        playlistId: string,
        playlist: PlaylistMeta | null
    ): boolean {
        return (
            playlist?._id === playlistId &&
            playlist.isFullStalkerPortal !== undefined
        );
    }
}

export function provideStalkerWorkspaceRouteSession(): Provider[] {
    return [
        StalkerWorkspaceRouteSession,
        {
            provide: ENVIRONMENT_INITIALIZER,
            multi: true,
            useValue: () => {
                inject(StalkerWorkspaceRouteSession);
            },
        },
    ];
}
