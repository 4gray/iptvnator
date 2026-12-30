import {
    DestroyRef,
    inject,
    Injectable,
    Injector,
    Signal,
    signal,
} from '@angular/core';
import {
    buildCollectionUid,
    CollectionContentType,
    CollectionScope,
    UnifiedCollectionItem,
} from '@iptvnator/portal/shared/util';
import type { StalkerPortalItem } from '@iptvnator/shared/interfaces';
import { stalkerFavoriteReference } from '@iptvnator/shared/interfaces/favorites-sync';
import { FavoriteChannelFoldersService } from './favorite-channel-folders.service';
import { FavoriteVodListsService } from './favorite-vod-lists.service';
import { createCollectionReloadIndicator } from './collection-reload-indicator';
import { UnifiedFavoritesDataService } from './unified-favorites-data.service';
import { UnifiedRecentDataService } from './unified-recent-data.service';

export type CollectionMode = 'favorites' | 'recent';

export interface CollectionLoadRequest {
    scope: CollectionScope;
    playlistId?: string;
    portalType?: string;
}

function stalkerRecentFavoriteUids(
    favorites: readonly UnifiedCollectionItem[],
    recentItems: readonly UnifiedCollectionItem[]
): string[] {
    const typedFavorites = new Set<string>();
    const legacyFavorites = new Set<string>();
    const typedById = new Map<string, Set<string>>();
    const recent: { uid: string; id: string; typedUid: string | null }[] = [];

    for (const [items, isFavorite] of [
        [favorites, true],
        [recentItems, false],
    ] as const) {
        for (const item of items) {
            if (item.sourceType !== 'stalker' || !item.stalkerId) continue;
            const id = buildCollectionUid(
                'stalker',
                item.playlistId,
                item.stalkerId
            );
            const ref =
                item.stalkerItem &&
                stalkerFavoriteReference(item.stalkerItem as StalkerPortalItem);
            const typedUid = ref
                ? buildCollectionUid(
                      'stalker',
                      item.playlistId,
                      JSON.stringify(ref)
                  )
                : null;
            if (typedUid) {
                const types = typedById.get(id) ?? new Set<string>();
                types.add(typedUid);
                typedById.set(id, types);
            }
            if (isFavorite) {
                if (typedUid) typedFavorites.add(typedUid);
                else legacyFavorites.add(id);
            } else {
                recent.push({ uid: item.uid, id, typedUid });
            }
        }
    }

    return recent
        .filter(({ id, typedUid }) => {
            if (typedUid && typedFavorites.has(typedUid)) return true;
            // Only use a legacy favorite when every known reference agrees.
            return (
                legacyFavorites.has(id) &&
                (typedById.get(id)?.size ?? 0) === (typedUid ? 1 : 0)
            );
        })
        .map(({ uid }) => uid);
}

/**
 * Reads and writes the rows of one unified collection (a favorites or a
 * recently-viewed list) and owns their loading state. Not `providedIn:
 * 'root'`: `UnifiedCollectionPageComponent` provides it, so every mounted
 * page has its own; the page itself keeps only the view concerns on top of
 * this.
 */
@Injectable()
export class UnifiedCollectionDataService {
    private readonly injector = inject(Injector);
    private readonly favoritesData = inject(UnifiedFavoritesDataService);
    private readonly recentData = inject(UnifiedRecentDataService);
    private readonly destroyRef = inject(DestroyRef);
    private readonly reloadIndicator = createCollectionReloadIndicator(
        this.destroyRef
    );

    /** First load with nothing on screen: the skeleton replaces the content. */
    readonly isLoading = signal(true);
    /**
     * A reload (scope switch, favorites reload) is in flight while the
     * previous items stay mounted. Never swaps to the skeleton, so a playing
     * channel and the focused toggle survive.
     */
    readonly isReloading = this.reloadIndicator.active;
    /** `isReloading` past its grace period: progress bar + dimming render. */
    readonly showReloadIndicator = this.reloadIndicator.visible;
    readonly allItems = signal<UnifiedCollectionItem[]>([]);
    readonly favoriteUidSet = signal<ReadonlySet<string>>(new Set<string>());

    private readonly request = signal<CollectionLoadRequest | null>(null);
    /**
     * The request that produced `allItems`. Actions on displayed rows (Clear,
     * drag reorder) must use it, not the scope toggle's current value: during
     * a reload the toggle already names the requested scope while the
     * previous rows are still on screen, and "This playlist" against global
     * rows would delete other playlists' favorites or write foreign URLs into
     * this playlist.
     */
    readonly loadedRequest: Signal<CollectionLoadRequest | null> =
        this.request.asReadonly();

    private requestId = 0;
    private profileGeneration = 0;

    /** Deferred confirmations and writes belong to the profile that started them. */
    captureProfile(): () => boolean {
        const generation = this.profileGeneration;
        return () =>
            generation === this.profileGeneration && !this.destroyRef.destroyed;
    }

    resetForProfile(): void {
        this.profileGeneration++;
        this.requestId++;
        this.allItems.set([]);
        this.favoriteUidSet.set(new Set());
        this.request.set(null);
        this.isLoading.set(true);
        this.reloadIndicator.settle();
    }

    /**
     * Replace the collection with the rows the request resolves to. Returns
     * the loaded rows, or `null` when the load was superseded by a newer one
     * or failed — in both cases the caller must not post-process it.
     */
    async load(
        params: CollectionLoadRequest & { mode: CollectionMode },
        options: {
            background?: boolean;
            prefetchedFavorites?: UnifiedCollectionItem[];
        } = {}
    ): Promise<UnifiedCollectionItem[] | null> {
        const requestId = ++this.requestId;
        const current = () =>
            requestId === this.requestId && !this.destroyRef.destroyed;
        // A background refresh (sync or another window changed the data) of
        // the rows already on screen swaps them in place: no progress bar,
        // no dimming. An empty view still takes the skeleton, which also
        // moves focus out of a list whose last row was just removed.
        const loaded = this.request();
        const background =
            options.background === true &&
            loaded !== null &&
            loaded.scope === params.scope &&
            loaded.playlistId === params.playlistId &&
            loaded.portalType === params.portalType;
        if (this.allItems().length === 0) {
            this.isLoading.set(true);
        } else if (!background) {
            this.reloadIndicator.begin();
        }

        try {
            const items =
                params.mode === 'favorites'
                    ? ((params.scope === 'all'
                          ? options.prefetchedFavorites
                          : undefined) ??
                      (await this.favoritesData.getFavorites(
                          params.scope,
                          params.playlistId,
                          params.portalType
                      )))
                    : await this.recentData.getRecentItems(
                          params.scope,
                          params.playlistId,
                          params.portalType
                      );
            if (!current()) return null;
            const favoriteUids =
                params.mode === 'favorites'
                    ? new Set(items.map((item) => item.uid))
                    : await this.loadFavoriteUidSet(params, items);
            if (!current()) {
                return null;
            }
            this.allItems.set(items);
            this.request.set({
                scope: params.scope,
                playlistId: params.playlistId,
                portalType: params.portalType,
            });
            this.favoriteUidSet.set(favoriteUids);
            return items;
        } catch {
            if (!current()) {
                return null;
            }
            // A failed background refresh keeps the stale rows visible.
            if (!background) this.allItems.set([]);
            return null;
        } finally {
            if (current()) {
                this.isLoading.set(false);
                this.reloadIndicator.settle();
            }
        }
    }

    async removeItem(
        mode: CollectionMode,
        item: UnifiedCollectionItem
    ): Promise<void> {
        const stillCurrent = this.captureProfile();
        const removed =
            mode === 'favorites'
                ? await this.favoritesData.removeFavorite(item)
                : await this.recentData.removeRecentItem(item);
        if (removed === false || !stillCurrent()) return;
        if (mode === 'favorites') {
            this.favoriteUidSet.update((favoriteUids) => {
                const nextFavoriteUids = new Set(favoriteUids);
                nextFavoriteUids.delete(item.uid);
                return nextFavoriteUids;
            });
        }
        this.allItems.update((items) =>
            items.filter((i) => i.uid !== item.uid)
        );
        if (mode === 'favorites') await this.releaseAssignments([item]);
    }

    async toggleFavorite(item: UnifiedCollectionItem): Promise<void> {
        const stillCurrent = this.captureProfile();
        const wasFavorite = this.favoriteUidSet().has(item.uid);
        const saved = wasFavorite
            ? await this.favoritesData.removeFavorite(item)
            : await this.favoritesData.addFavorite(item);
        if (saved === false || !stillCurrent()) return;

        this.favoriteUidSet.update((favoriteUids) => {
            const nextFavoriteUids = new Set(favoriteUids);
            if (wasFavorite) nextFavoriteUids.delete(item.uid);
            else nextFavoriteUids.add(item.uid);
            return nextFavoriteUids;
        });
        await this.releaseAssignments([item]);
    }

    async reorder(
        items: UnifiedCollectionItem[],
        request: CollectionLoadRequest
    ): Promise<void> {
        const nonLive = this.allItems().filter((i) => i.contentType !== 'live');
        this.allItems.set([...items, ...nonLive]);
        await this.favoritesData.reorder(items, request);
    }

    /** Drop every row of one type from the list, without persisting. */
    dropContentType(contentType: CollectionContentType): void {
        this.allItems.update((items) =>
            items.filter((item) => item.contentType !== contentType)
        );
    }

    async clearFavorites(items: UnifiedCollectionItem[]): Promise<boolean> {
        const stillCurrent = this.captureProfile();
        const cleared = await this.favoritesData.clearFavorites(items);
        if (cleared !== false && stillCurrent())
            await this.releaseAssignments(items);
        return cleared;
    }

    private async releaseAssignments(
        items: UnifiedCollectionItem[]
    ): Promise<void> {
        const live = items.filter((item) => item.contentType === 'live');
        const titles = items.filter((item) => item.contentType !== 'live');
        try {
            await Promise.all([
                live.length
                    ? this.injector
                          .get(FavoriteChannelFoldersService)
                          .unfile(live)
                    : undefined,
                titles.length
                    ? this.injector.get(FavoriteVodListsService).forget(titles)
                    : undefined,
            ]);
        } catch {
            // The provider has already confirmed the membership change.
        }
    }

    removeRecentItemsBatch(items: UnifiedCollectionItem[]): Promise<boolean> {
        return this.recentData.removeRecentItemsBatch(items);
    }

    /** Move a just-played item back to the head of the recent list. */
    promoteRecentItem(item: UnifiedCollectionItem): void {
        this.allItems.update((items) => {
            const nextItems = [
                item,
                ...items.filter((candidate) => candidate.uid !== item.uid),
            ];
            return nextItems.sort(
                (a, b) =>
                    new Date(b.viewedAt ?? 0).getTime() -
                    new Date(a.viewedAt ?? 0).getTime()
            );
        });
    }

    private async loadFavoriteUidSet(
        params: CollectionLoadRequest,
        recentItems: UnifiedCollectionItem[]
    ): Promise<ReadonlySet<string>> {
        try {
            const favorites = await this.favoritesData.getFavorites(
                params.scope,
                params.playlistId,
                params.portalType
            );
            const uids = new Set(
                favorites
                    .filter((item) => item.sourceType !== 'stalker')
                    .map((item) => item.uid)
            );
            for (const uid of stalkerRecentFavoriteUids(
                favorites,
                recentItems
            )) {
                uids.add(uid);
            }
            await Promise.all(
                recentItems.map(async (item) => {
                    if (item.sourceType !== 'xtream' || !uids.has(item.uid))
                        return;
                    // Favorites can retain an older, incompatible movie with this UID.
                    // Let the owning data source check this exact recent catalog row.
                    const matches = await this.favoritesData
                        .isXtreamFavorite(item)
                        .catch(() => false);
                    if (!matches) uids.delete(item.uid);
                })
            );
            return uids;
        } catch {
            return new Set<string>();
        }
    }
}
