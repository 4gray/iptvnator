import {
    ChangeDetectionStrategy,
    Component,
    DestroyRef,
    computed,
    effect,
    forwardRef,
    inject,
    input,
    output,
    signal,
    untracked,
} from '@angular/core';
import { NotificationService } from '@iptvnator/services/notifications';
import { Router } from '@angular/router';
import { TranslateService } from '@ngx-translate/core';
import {
    PortalDetailShellComponent,
    VIEW_IN_PORTAL_HANDOFF,
    ViewInPortalHandoff,
} from '@iptvnator/ui/components';
import {
    createLogger,
    getUnifiedCollectionDetailNavigation,
    PORTAL_EXTERNAL_PLAYBACK,
    PORTAL_PLAYBACK_POSITIONS,
    PORTAL_PLAYER,
    SeriesResumeTarget,
    UnifiedCollectionItem,
} from '@iptvnator/portal/shared/util';
import {
    buildStalkerSelectedVodItem,
    clearStalkerDetailViewState,
    createStalkerDetailViewState,
    createStalkerInlineDetailState,
    normalizeStalkerEntityId,
    StalkerSelectedVodItem,
    StalkerCollectionMetadataService,
    mergeStalkerDisplayInfo,
} from '@iptvnator/portal/stalker/data-access';
import { StalkerStore } from '@iptvnator/portal/stalker/data-access/store';
import type { PlaybackFallbackRequest } from '@iptvnator/ui/playback';
import {
    PlaybackPositionRuntimeBridgeService,
    PlaylistsService,
} from '@iptvnator/services';
import { Playlist, VodDetailsItem } from '@iptvnator/shared/interfaces';
import { firstValueFrom } from 'rxjs';
import { StalkerInlineDetailComponent } from './stalker-inline-detail/stalker-inline-detail.component';
import { STALKER_SERIES_RESUME_TARGET } from './stalker-series-view/stalker-series-resume';
import {
    resolveStalkerCollectionDetailMode,
    stalkerCollectionPreparationKey,
    resolveStalkerCollectionItem,
    resolveStalkerCollectionSelectedCategory,
    StalkerDetailCategory,
} from './stalker-collection-detail-mode';
import { StalkerCollectionFavoritesController } from './stalker-collection-favorites.controller';
import { StalkerCollectionPlaybackController } from './stalker-collection-playback.controller';
import { resumeStalkerCollectionVodFromMiniPlayer } from './stalker-vod-mini-player-resume';
import {
    captureStalkerCollectionStoreState,
    restoreStalkerCollectionStoreState,
} from './stalker-collection-store-snapshot';

@Component({
    selector: 'app-stalker-collection-detail',
    imports: [PortalDetailShellComponent, StalkerInlineDetailComponent],
    template: `
        @if (inlineDetail().categoryId) {
            <app-stalker-inline-detail
                [playbackSessionKey]="playbackSessionKey()"
                [categoryId]="inlineDetail().categoryId"
                [seriesItem]="inlineDetail().seriesItem"
                [isSeries]="inlineDetail().isSeries"
                [vodDetailsItem]="inlineDetail().vodDetailsItem"
                [isFavorite]="isSelectedVodFavorite()"
                [playbackPosition]="selectedVodPlaybackPosition()"
                [inlinePlayback]="inlinePlayback()"
                [externalPlayback]="externalPlayback.activeSession()"
                [isWatched]="playback.watchedToggle.isWatched()"
                [watchedToggleBusy]="playback.watchedToggle.busy()"
                [watchedToggleReady]="playback.positionLoaded()"
                [playbackStartPending]="playback.playbackStartPending()"
                (backClicked)="closeRequested.emit()"
                (playClicked)="onVodPlay($event)"
                (resumeClicked)="onVodResume($event)"
                (favoriteToggled)="onVodFavoriteToggled($event)"
                (watchedToggled)="playback.toggleSelectedVodWatched($event)"
                (inlineTimeUpdated)="handleInlineTimeUpdate($event)"
                (inlinePlaybackClosed)="closeInlinePlayer()"
                (streamUrlCopied)="showCopyNotification()"
                (inlineExternalFallbackRequested)="
                    handleExternalFallbackRequest($event)
                "
                (externalPlayRequested)="
                    playback.vodDetailActions.openExternal($event)
                "
                (resetProgressRequested)="
                    playback.vodDetailActions.resetProgress($event)
                "
            />
        } @else {
            <app-portal-detail-shell
                [isLoading]="true"
                [backAvailable]="false"
            />
        }
    `,
    changeDetection: ChangeDetectionStrategy.OnPush,
    providers: [
        {
            provide: VIEW_IN_PORTAL_HANDOFF,
            useExisting: forwardRef(() => StalkerCollectionDetailComponent),
        },
        {
            // The nested series view reads the one-shot resume handoff
            // through this token, like the Xtream detail injector does.
            provide: STALKER_SERIES_RESUME_TARGET,
            useFactory: (host: StalkerCollectionDetailComponent) =>
                host.seriesResume,
            deps: [forwardRef(() => StalkerCollectionDetailComponent)],
        },
    ],
    styles: [
        `
            :host {
                display: block;
                width: 100%;
                height: 100%;
                min-height: 0;
            }
        `,
    ],
})
export class StalkerCollectionDetailComponent implements ViewInPortalHandoff {
    readonly item = input<UnifiedCollectionItem | null>(null);
    readonly seriesResume = input<SeriesResumeTarget | null>(null);
    readonly closeRequested = output<void>();

    private readonly playlistsService = inject(PlaylistsService);
    private readonly router = inject(Router);
    private readonly stalkerStore = inject(StalkerStore);
    private readonly metadata = inject(StalkerCollectionMetadataService);
    readonly externalPlayback = inject(PORTAL_EXTERNAL_PLAYBACK);
    private readonly playbackPositions = inject(PORTAL_PLAYBACK_POSITIONS);
    private readonly portalPlayer = inject(PORTAL_PLAYER);
    private readonly notifications = inject(NotificationService);
    private readonly translateService = inject(TranslateService);
    private readonly logger = createLogger('StalkerCollectionDetail');
    private readonly originalState = captureStalkerCollectionStoreState(
        this.stalkerStore
    );

    private readonly favorites = new StalkerCollectionFavoritesController({
        playlistsService: this.playlistsService,
        stalkerStore: this.stalkerStore,
        vodDetailsItem: () => this.vodDetailsItem(),
    });

    readonly playback = new StalkerCollectionPlaybackController({
        item: () => this.item(),
        stalkerStore: this.stalkerStore,
        playbackPositions: this.playbackPositions,
        portalPlayer: this.portalPlayer,
        externalPlayback: this.externalPlayback,
        notifications: this.notifications,
        translateService: this.translateService,
        logger: this.logger,
    });

    readonly inlinePlayback = this.playback.inlinePlayback;
    readonly playbackSessionKey = this.playback.playbackSessionKey;
    readonly selectedVodPlaybackPosition =
        this.playback.selectedVodPlaybackPosition;
    readonly isSelectedVodFavorite = this.favorites.isFavorite;
    readonly portalFavorites = this.favorites.resource;

    readonly itemDetails = signal<StalkerSelectedVodItem | null>(null);
    readonly vodDetailsItem = signal<VodDetailsItem | null>(null);
    readonly detailCategoryOverride = signal<StalkerDetailCategory | null>(
        null
    );
    readonly inlineDetail = computed(() =>
        createStalkerInlineDetailState(
            this.itemDetails(),
            this.vodDetailsItem(),
            this.detailCategoryOverride()
        )
    );

    readonly viewInPortalAvailable = computed(() => {
        const item = this.item();
        return !!item && getUnifiedCollectionDetailNavigation(item) !== null;
    });
    readonly viewInPortalPlaylistName = computed(
        () => this.item()?.playlistName ?? null
    );

    private initRequestId = 0;
    private preparedIdentity: string | null = null;
    private currentPlaybackOwnerKey = '';

    constructor() {
        const unsubscribePositionUpdates = inject(
            PlaybackPositionRuntimeBridgeService
        ).onPlaybackPositionUpdate((data) =>
            this.playback.applyRuntimePosition(data)
        );
        inject(DestroyRef).onDestroy(() => unsubscribePositionUpdates?.());
        resumeStalkerCollectionVodFromMiniPlayer(this);

        effect(() => {
            this.portalFavorites.value();
            this.favorites.sync();
        });

        effect(() => {
            const item = this.item();
            this.metadata.revision();
            const playbackOwnerKey = this.playbackSessionKey();
            untracked(() => {
                if (playbackOwnerKey !== this.currentPlaybackOwnerKey) {
                    // A start the left item still resolves no longer
                    // applies; a return to it must not find Play held.
                    this.playback.retirePendingStart(
                        this.currentPlaybackOwnerKey
                    );
                    this.currentPlaybackOwnerKey = playbackOwnerKey;
                    this.closeInlinePlayer();
                }
                void this.prepareDetail(item);
            });
        });

        // TMDB enrichment patches the STORE's selected item asynchronously;
        // this view renders local snapshots — pull the enriched copy back
        // in when it belongs to the currently shown item.
        effect(() => {
            const selected = this.stalkerStore.selectedItem();
            const current = this.itemDetails();
            if (!selected || !current || selected === current) {
                return;
            }
            const selectedId = normalizeStalkerEntityId(
                selected.id ?? selected.stream_id
            );
            if (
                !selectedId ||
                selectedId !== normalizeStalkerEntityId(current.id)
            ) {
                return;
            }

            const enriched = selected as StalkerSelectedVodItem;
            this.itemDetails.set(enriched);
            if (this.vodDetailsItem()) {
                const playlistId =
                    this.stalkerStore.currentPlaylist()?._id ?? '';
                this.vodDetailsItem.set(
                    createStalkerDetailViewState(enriched, playlistId)
                        .vodDetailsItem
                );
            }
        });
    }

    ngOnDestroy(): void {
        ++this.initRequestId;
        restoreStalkerCollectionStoreState(
            this.stalkerStore,
            this.originalState
        );
        this.closeInlinePlayer();
    }

    openInPortal(): void {
        const item = this.item();
        const navigation = item
            ? getUnifiedCollectionDetailNavigation(item, {
                  returnTo: this.router.url,
              })
            : null;
        if (navigation) {
            void this.router.navigate(navigation.link, {
                state: navigation.state,
            });
        }
    }

    onVodPlay(item: VodDetailsItem): void {
        this.playback.onVodPlay(item);
    }

    onVodResume(event: {
        item: VodDetailsItem;
        positionSeconds: number;
    }): void {
        this.playback.onVodResume(event);
    }

    onVodFavoriteToggled(event: {
        item: VodDetailsItem;
        isFavorite: boolean;
    }): void {
        this.favorites.toggle(event);
    }

    handleInlineTimeUpdate(event: {
        currentTime: number;
        duration: number;
    }): void {
        this.playback.handleInlineTimeUpdate(event);
    }

    closeInlinePlayer(): void {
        this.playback.closeInlinePlayer();
    }

    showCopyNotification(): void {
        this.playback.showCopyNotification();
    }

    handleExternalFallbackRequest(request: PlaybackFallbackRequest): void {
        this.playback.handleExternalFallbackRequest(request);
    }

    private async prepareDetail(
        item: UnifiedCollectionItem | null
    ): Promise<void> {
        const requestId = ++this.initRequestId;

        if (!item) {
            this.clearLocalDetailState();
            this.closeInlinePlayer();
            return;
        }

        const playlist = await this.loadPlaylist(item.playlistId);
        if (requestId !== this.initRequestId) {
            return;
        }

        if (!playlist?.macAddress || !playlist.portalUrl) {
            this.clearLocalDetailState();
            return;
        }

        const identity = stalkerCollectionPreparationKey(item, playlist);
        const stalkerItem = this.metadata.item(
            playlist,
            resolveStalkerCollectionItem(item)
        );
        if (identity === this.preparedIdentity && this.itemDetails()) {
            const current = this.itemDetails()!;
            const enriched = mergeStalkerDisplayInfo(current, stalkerItem);
            if (enriched !== current)
                this.stalkerStore.setSelectedItem(enriched);
            return;
        }
        if (this.preparedIdentity) this.closeInlinePlayer();
        await this.stalkerStore.setCurrentPlaylist(playlist);
        if (requestId !== this.initRequestId) {
            return;
        }

        this.preparedIdentity = identity;
        const detailMode = resolveStalkerCollectionDetailMode(
            item,
            stalkerItem
        );
        const itemDetails = buildStalkerSelectedVodItem(
            stalkerItem as never,
            detailMode.needsSeriesFetch
        );

        this.detailCategoryOverride.set(detailMode.category);
        this.stalkerStore.setSelectedContentType(
            detailMode.selectedContentType
        );
        this.stalkerStore.setSelectedCategory(
            resolveStalkerCollectionSelectedCategory(
                item,
                stalkerItem,
                detailMode
            )
        );
        this.stalkerStore.setSelectedItem(itemDetails);
        this.itemDetails.set(itemDetails);

        if (detailMode.hasEmbeddedSeries) {
            // Embedded-series snapshots freeze the episode list at
            // favorite/recent time; re-fetch in the background so new
            // episodes appear. The store patch flows back into
            // itemDetails via the selected-item sync effect above.
            void this.stalkerStore.refreshEmbeddedSeriesSelection();
        }

        if (
            detailMode.selectedContentType === 'vod' &&
            !detailMode.hasEmbeddedSeries &&
            !detailMode.needsSeriesFetch
        ) {
            const detailViewState = createStalkerDetailViewState(
                itemDetails,
                playlist._id
            );
            this.itemDetails.set(detailViewState.itemDetails);
            this.vodDetailsItem.set(detailViewState.vodDetailsItem);
            this.favorites.sync();
            void this.playback.loadSelectedVodPosition(
                playlist._id,
                Number(detailViewState.itemDetails?.id)
            );
            return;
        }

        const cleared = clearStalkerDetailViewState();
        this.vodDetailsItem.set(cleared.vodDetailsItem);
        this.favorites.reset();
        this.playback.clearSelectedVodPosition();
    }

    private async loadPlaylist(playlistId: string): Promise<Playlist | null> {
        try {
            return (
                (await firstValueFrom(
                    this.playlistsService.getPlaylistById(playlistId)
                )) ?? null
            );
        } catch {
            return null;
        }
    }

    private clearLocalDetailState(): void {
        this.preparedIdentity = null;
        const cleared = clearStalkerDetailViewState();
        this.itemDetails.set(cleared.itemDetails);
        this.vodDetailsItem.set(cleared.vodDetailsItem);
        this.detailCategoryOverride.set(null);
        this.favorites.reset();
        this.playback.clearSelectedVodPosition();
    }
}
