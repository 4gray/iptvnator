import {
    activePersonalScope,
    capturePersonalScopeGuard,
} from '@iptvnator/services/profiles/active-scope';
import { captureHistoryOwner } from '@iptvnator/services/history-events';
import { sourceConnection } from '@iptvnator/services/source-sync/connection';
import {
    favoriteReferenceKey,
    stalkerFavoriteReference,
} from '@iptvnator/shared/interfaces/favorites-sync';
import { FAVORITES_PLAYLIST_BRIDGE } from '@iptvnator/services/favorites-events';
import type { ElectronBridgeFavoriteReorderUpdate } from '@iptvnator/shared/interfaces';
import { inject, Injectable } from '@angular/core';
import { StalkerCollectionMetadataService } from '@iptvnator/portal/stalker/data-access';
import { normalizeXtreamContentTypes } from '@iptvnator/shared/interfaces';
import { Store } from '@ngrx/store';
import { TranslateService } from '@ngx-translate/core';
import { PlaylistActions, selectAllPlaylistsMeta } from '@iptvnator/m3u-state';
import { firstValueFrom, map } from 'rxjs';
import {
    DatabaseService,
    missingXtreamLiveFavoriteId,
    PlaylistsService,
    RuntimeCapabilitiesService,
    SourceActivityService,
    USER_DATA_STORAGE,
} from '@iptvnator/services';
import {
    Channel,
    extractStalkerItemId,
    extractStalkerItemPoster,
    extractStalkerItemTitle,
    extractStalkerItemType,
    isStalkerRadioItem,
    isStalkerSeriesItem,
    normalizeStalkerDate,
    Playlist,
    PlaylistMeta,
    StalkerPortalItem,
} from '@iptvnator/shared/interfaces';
import {
    buildCollectionUid,
    buildXtreamCollectionUid,
    CollectionScope,
    isStalkerItem,
    UnifiedCollectionItem,
    xtreamContentType,
    XtreamFavoriteRow,
} from '@iptvnator/portal/shared/util';
import {
    XTREAM_DATA_SOURCE,
    XtreamFavoriteItem,
} from '@iptvnator/portal/xtream/data-access';
import { readM3uFavoritesDocument } from './m3u-favorites-read';
import {
    matchStalkerFavoriteRows,
    stalkerFavoriteRowIdentity,
} from './stalker-favorite-identity';
import { m3uRowUpdateDate } from './m3u-row-source.service';

function favoritesOrderKey(): string {
    const key = 'global-favorites-channel-order-v1';
    const scope = activePersonalScope();
    return scope === 'shared' ? key : `${key}:${scope}`;
}

type PlaylistWithChannels = Omit<Playlist, 'playlist'> & {
    readonly playlist?: { readonly items?: Channel[] };
};
type StalkerPortalFavoriteItem = StalkerPortalItem & {
    category_id?: string;
    raw?: string;
    [key: string]: unknown;
};

@Injectable({ providedIn: 'root' })
export class UnifiedFavoritesDataService {
    private readonly stalkerMetadata = inject(StalkerCollectionMetadataService);
    private readonly favoriteSync = inject(FAVORITES_PLAYLIST_BRIDGE);
    private readonly store = inject(Store);
    private readonly dbService = inject(DatabaseService);
    private readonly playlistsService = inject(PlaylistsService);
    private readonly translate = inject(TranslateService);
    private readonly runtime = inject(RuntimeCapabilitiesService);
    private readonly activity = inject(SourceActivityService);
    private readonly xtreamDataSource = inject(XTREAM_DATA_SOURCE);
    private readonly userDataStorage = inject(USER_DATA_STORAGE);

    async getFavorites(
        scope: CollectionScope,
        playlistId?: string,
        portalType?: string
    ): Promise<UnifiedCollectionItem[]> {
        if (scope === 'playlist' && playlistId) {
            return this.getPlaylistFavorites(playlistId, portalType);
        }
        return this.getAllFavorites();
    }

    /** A failed read cannot establish that it is safe to add membership. */
    getPlaylistFavoritesForMembership(
        playlistId: string,
        sourceType: UnifiedCollectionItem['sourceType']
    ): Promise<UnifiedCollectionItem[]> {
        return this.getPlaylistFavorites(playlistId, sourceType, true);
    }

    async addFavorite(item: UnifiedCollectionItem): Promise<boolean> {
        switch (item.sourceType) {
            case 'm3u':
                await this.addM3uFavorite(item);
                break;
            case 'xtream':
                return this.writeXtreamFavorite(item, (current) =>
                    this.addXtreamFavorite(item, current)
                );
            case 'stalker':
                await this.addStalkerFavorite(item);
                break;
        }
        return true;
    }

    /** A reused provider ID alone cannot determine a recent row's favorite status. */
    async isXtreamFavorite(item: UnifiedCollectionItem): Promise<boolean> {
        const contentId =
            item.contentId ?? (await this.resolveXtreamContentId(item));
        if (contentId == null) return false;
        if (await this.xtreamFavoritesBridge(item.playlistId)) {
            return this.dbService.isFavorite(contentId, item.playlistId);
        }
        return this.xtreamDataSource.isFavorite(
            {
                id: contentId,
                providerId: item.xtreamId,
                type: item.contentType,
                ...(item.xtreamIdentity
                    ? { identity: item.xtreamIdentity }
                    : {}),
            },
            item.playlistId
        );
    }

    async removeFavorite(item: UnifiedCollectionItem): Promise<boolean> {
        switch (item.sourceType) {
            case 'm3u': {
                await this.transformM3uFavorites(item.playlistId, (current) =>
                    current.filter(
                        (favoriteId) =>
                            favoriteId !== item.streamUrl &&
                            favoriteId !== item.channelId
                    )
                );
                break;
            }
            case 'xtream':
                return this.writeXtreamFavorite(item, (current) =>
                    this.removeXtreamFavorite(item, current)
                );
            case 'stalker': {
                const sourceItemId = item.stalkerId ?? item.uid.split('::')[2];
                await firstValueFrom(
                    this.playlistsService.removeFromPortalFavorites(
                        item.playlistId,
                        sourceItemId,
                        item.stalkerItem as StalkerPortalItem
                    )
                );
                break;
            }
        }
        return true;
    }

    private async addM3uFavorite(item: UnifiedCollectionItem): Promise<void> {
        const favoriteId = item.streamUrl ?? item.channelId;
        if (!favoriteId) {
            return;
        }

        await this.transformM3uFavorites(item.playlistId, (current) =>
            current.includes(favoriteId) ? current : [...current, favoriteId]
        );
    }

    private isSqliteLive(item: UnifiedCollectionItem): boolean {
        return (
            item.contentType === 'live' &&
            this.runtime.supportsXtreamSqliteDataSource
        );
    }

    private writeXtreamFavorite(
        item: UnifiedCollectionItem,
        write: (current: () => boolean) => Promise<boolean | void>
    ): Promise<boolean> {
        const current = captureHistoryOwner(
            sourceConnection()?.instanceId,
            item.playlistId,
            () => sourceConnection()?.instanceId,
            'favorites'
        );
        const run = async () => {
            if (!current()) return false;
            const saved = await write(current);
            return saved !== false && current();
        };
        return this.isSqliteLive(item)
            ? this.activity.runWhenIdle(item.playlistId, run)
            : run();
    }

    private async removeXtreamFavorite(
        item: UnifiedCollectionItem,
        current: () => boolean
    ): Promise<boolean | void> {
        const electron = await this.xtreamFavoritesBridge(item.playlistId);
        if (electron) {
            const target = await this.xtreamFavoriteRemovalTarget(item);
            if (target == null || !current()) return false;
            const result = await electron.dbRemoveFavorite(
                target,
                item.playlistId
            );
            if (result?.success === false)
                throw new Error('Favorite could not be removed');
            return;
        }
        if (!current() || (item.contentId == null && item.xtreamId == null))
            return;
        await this.xtreamDataSource.removeFavorite(
            {
                id: item.contentId ?? item.xtreamId!,
                providerId: item.xtreamId,
                type: item.contentType,
                ...(item.xtreamIdentity
                    ? { identity: item.xtreamIdentity }
                    : {}),
            },
            item.playlistId
        );
    }

    private async xtreamFavoriteRemovalTarget(item: UnifiedCollectionItem) {
        if (item.favoriteId != null) return { favoriteId: item.favoriteId };
        const contentId = await this.xtreamFavoriteContentId(item);
        if (contentId != null || !this.isSqliteLive(item)) return contentId;
        // A startup replacement can drop the recent item's Live TV row while
        // retaining its favorite. Use the same filtered source read as Favorites.
        const favorites = await this.dbService.getFavorites(item.playlistId);
        const favoriteId = missingXtreamLiveFavoriteId(
            favorites,
            item.xtreamId
        );
        return favoriteId == null ? null : { favoriteId };
    }

    private async xtreamFavoriteContentId(item: UnifiedCollectionItem) {
        // Collection rows can still contain their pre-refresh SQLite ID.
        if (this.isSqliteLive(item) && item.xtreamId != null)
            return this.resolveXtreamContentId(item);
        return item.contentId ?? this.resolveXtreamContentId(item);
    }

    private async addXtreamFavorite(
        item: UnifiedCollectionItem,
        current: () => boolean
    ): Promise<void> {
        const contentId = await this.xtreamFavoriteContentId(item);
        if (!current()) return;
        if (contentId == null) {
            throw new Error('Favorite could not be saved');
        }

        const electron = await this.xtreamFavoritesBridge(item.playlistId);
        if (!current()) return;
        if (!electron) {
            await this.xtreamDataSource.addFavorite(
                {
                    id: contentId,
                    providerId: item.xtreamId,
                    type: item.contentType,
                    ...(item.xtreamIdentity
                        ? { identity: item.xtreamIdentity }
                        : {}),
                },
                item.playlistId,
                item.posterUrl ?? item.logo ?? undefined
            );
            return;
        }

        const result = await electron.dbAddFavorite(
            contentId,
            item.playlistId,
            item.posterUrl ?? item.logo ?? undefined
        );
        if (!result.success) {
            throw new Error(result.error ?? 'Favorite could not be saved');
        }
    }

    private async addStalkerFavorite(
        item: UnifiedCollectionItem
    ): Promise<void> {
        const stalkerItem: StalkerPortalItem =
            (item.stalkerItem as StalkerPortalItem | undefined) ?? {};
        const vodSeries = isStalkerSeriesItem(stalkerItem);
        const favorite: StalkerPortalFavoriteItem = {
            ...stalkerItem,
            favoriteContentType:
                item.contentType === 'series'
                    ? vodSeries
                        ? 'vod'
                        : 'series'
                    : item.contentType === 'movie'
                      ? 'vod'
                      : item.radio === 'true'
                        ? 'radio'
                        : 'itv',
            id:
                item.stalkerId ??
                extractStalkerItemId(stalkerItem) ??
                item.uid.split('::')[2],
            cmd: item.stalkerCmd ?? stalkerItem.cmd,
            title: item.name,
            name: stalkerItem.name ?? item.name,
            o_name: stalkerItem.o_name ?? item.name,
            category_id: String(
                item.categoryId ??
                    stalkerItem.category_id ??
                    (item.radio === 'true' || isStalkerRadioItem(stalkerItem)
                        ? 'radio'
                        : 'itv')
            ),
            cover:
                stalkerItem.cover ?? item.logo ?? item.posterUrl ?? undefined,
            logo: stalkerItem.logo ?? item.logo ?? item.posterUrl ?? undefined,
            radio:
                item.radio === 'true' || isStalkerRadioItem(stalkerItem)
                    ? true
                    : undefined,
            added_at: new Date().toISOString(),
        };

        const updated = await firstValueFrom(
            this.playlistsService.addPortalFavorite(item.playlistId, favorite)
        );
        if (updated?.favorites) {
            this.store.dispatch(
                PlaylistActions.updatePlaylistMeta({
                    persist: false,
                    playlist: {
                        _id: item.playlistId,
                        favorites: updated.favorites,
                    } as PlaylistMeta,
                })
            );
        }
    }

    async clearFavorites(items: UnifiedCollectionItem[]): Promise<boolean> {
        if (items.length === 0) return true;

        const [, clearedXtream] = await Promise.all([
            this.clearM3uFavorites(
                items.filter((item) => item.sourceType === 'm3u')
            ),
            this.clearXtreamFavorites(
                items.filter((item) => item.sourceType === 'xtream')
            ),
            this.clearStalkerFavorites(
                items.filter((item) => item.sourceType === 'stalker')
            ),
        ]);
        return clearedXtream;
    }

    async reorder(
        items: UnifiedCollectionItem[],
        options?: {
            scope: CollectionScope;
            playlistId?: string;
            portalType?: string;
        }
    ): Promise<void> {
        if (
            options?.scope === 'playlist' &&
            options.playlistId &&
            options.portalType === 'm3u'
        ) {
            const orderedIds = items
                .map((item) => item.streamUrl ?? item.channelId ?? '')
                .filter((value) => value.length > 0);
            const orderedIdSet = new Set(orderedIds);
            await this.transformM3uFavorites(options.playlistId, (current) => [
                ...orderedIds,
                ...current.filter((favorite) => !orderedIdSet.has(favorite)),
            ]);
            return;
        }

        if (
            options?.scope === 'playlist' &&
            options.playlistId &&
            options.portalType === 'stalker'
        ) {
            const rows = items.filter(
                (item) =>
                    item.sourceType === 'stalker' &&
                    item.playlistId === options.playlistId
            );
            const shared = this.favoriteSync.active();
            await firstValueFrom(
                this.playlistsService.transformPlaylistFavorites(
                    options.playlistId,
                    (current) => {
                        const currentFavorites = current.filter(isStalkerItem);
                        const reorderedFavorites = matchStalkerFavoriteRows(
                            currentFavorites,
                            rows,
                            shared
                        );
                        if (!reorderedFavorites.size) return current;
                        return [
                            ...reorderedFavorites,
                            ...currentFavorites.filter(
                                (favorite) => !reorderedFavorites.has(favorite)
                            ),
                            ...current.filter(
                                (favorite) => !isStalkerItem(favorite)
                            ),
                        ];
                    }
                )
            );
            return;
        }

        const requireProfile = capturePersonalScopeGuard();
        const updates = this.buildXtreamPositionUpdates(items);
        const nativeSources = new Set<string>();
        let electron: Window['electron'] | undefined;
        for (const id of new Set(updates.map((update) => update.playlist_id))) {
            const bridge = await this.xtreamFavoritesBridge(id);
            if (bridge) {
                nativeSources.add(id);
                electron = bridge;
            }
        }
        requireProfile();
        const xtreamUpdates = updates.filter((update) =>
            nativeSources.has(update.playlist_id)
        );

        if (
            options?.scope === 'playlist' &&
            options.playlistId &&
            options.portalType === 'xtream'
        ) {
            if (xtreamUpdates.length > 0 && electron) {
                await electron.dbReorderGlobalFavorites(xtreamUpdates);
            } else {
                const reordered = items.map((item) => item.uid);
                const subset = new Set(reordered);
                let index = 0;
                const merged = (await this.getSavedOrder()).map((uid) =>
                    subset.has(uid) ? reordered[index++] : uid
                );
                requireProfile();
                await this.saveOrder([...merged, ...reordered.slice(index)]);
            }
            return;
        }

        await Promise.all([
            xtreamUpdates.length > 0 && electron
                ? electron.dbReorderGlobalFavorites(xtreamUpdates)
                : Promise.resolve(),
            this.saveOrder(items.map((item) => item.uid)),
        ]);
    }

    private async getAllFavorites(): Promise<UnifiedCollectionItem[]> {
        const [m3u, xtream, stalker, order] = await Promise.all([
            this.getM3uFavorites(),
            this.getXtreamAllFavorites(),
            this.getStalkerAllFavorites(),
            this.getSavedOrder(),
        ]);
        return this.applyOrder([...m3u, ...xtream, ...stalker], order);
    }

    private async clearM3uFavorites(
        items: UnifiedCollectionItem[]
    ): Promise<void> {
        const groupedItems = this.groupItemsByPlaylist(items);

        await Promise.all(
            Array.from(groupedItems.entries()).map(
                async ([playlistId, playlistItems]) => {
                    const targetIds = new Set<string>();
                    playlistItems.forEach((item) => {
                        [item.streamUrl, item.channelId].forEach((value) => {
                            const normalized = value?.trim();
                            if (normalized) {
                                targetIds.add(normalized);
                            }
                        });
                    });

                    await this.transformM3uFavorites(playlistId, (current) =>
                        current.filter(
                            (favorite) => !targetIds.has(favorite.trim())
                        )
                    );
                }
            )
        );
    }

    private async clearXtreamFavorites(
        items: UnifiedCollectionItem[]
    ): Promise<boolean> {
        const results = await Promise.all(
            items.map((item) => this.removeFavorite(item))
        );
        return results.every((removed) => removed);
    }

    private async clearStalkerFavorites(
        items: UnifiedCollectionItem[]
    ): Promise<void> {
        const groupedItems = this.groupItemsByPlaylist(items);
        const shared = this.favoriteSync.active();

        await Promise.all(
            Array.from(groupedItems.entries()).map(
                async ([playlistId, playlistItems]) => {
                    await firstValueFrom(
                        this.playlistsService.transformPlaylistFavorites(
                            playlistId,
                            (current) => {
                                const selected = matchStalkerFavoriteRows(
                                    current.filter(isStalkerItem),
                                    playlistItems,
                                    shared
                                );
                                return current.filter(
                                    (favorite) =>
                                        !isStalkerItem(favorite) ||
                                        !selected.has(favorite)
                                );
                            }
                        )
                    );
                }
            )
        );
    }

    private async getPlaylistFavorites(
        playlistId: string,
        portalType?: string,
        strict = false
    ): Promise<UnifiedCollectionItem[]> {
        if (portalType === 'xtream')
            return this.getXtreamPlaylistFavorites(playlistId, strict);
        if (portalType === 'stalker')
            return this.getStalkerPlaylistFavorites(playlistId, strict);
        return this.getM3uPlaylistFavorites(playlistId, strict);
    }

    private async getM3uFavorites(): Promise<UnifiedCollectionItem[]> {
        const allMeta = await this.getAllMeta();
        const results: UnifiedCollectionItem[] = [];
        for (const meta of allMeta.filter(
            (p) => p._id && !p.serverUrl && !p.macAddress
        )) {
            results.push(...(await this.extractM3uFavorites(meta)));
        }
        return results;
    }

    private async getM3uPlaylistFavorites(
        id: string,
        strict: boolean
    ): Promise<UnifiedCollectionItem[]> {
        const meta = await this.getPlaylistMeta(id, strict);
        return meta ? this.extractM3uFavorites(meta, strict) : [];
    }

    private async readM3uPlaylist(
        playlistId: string,
        strict: boolean
    ): Promise<PlaylistWithChannels | undefined> {
        let playlist: PlaylistWithChannels | undefined;
        try {
            playlist = (await firstValueFrom(
                this.playlistsService.getPlaylistById(playlistId)
            )) as PlaylistWithChannels | undefined;
        } catch (error) {
            if (strict) throw error;
            return undefined;
        }
        if (strict && !playlist)
            throw new Error('Favorite source is unavailable');
        return playlist && this.favoriteSync.project(playlist);
    }

    private async extractM3uFavorites(
        meta: PlaylistMeta,
        strict = false
    ): Promise<UnifiedCollectionItem[]> {
        if (!strict && !meta.favorites?.length) return [];

        const playlist =
            (strict
                ? null
                : await readM3uFavoritesDocument(
                      this.playlistsService,
                      this.favoriteSync,
                      meta._id
                  )) ?? (await this.readM3uPlaylist(meta._id, strict));
        const favoriteIds = ((playlist?.favorites ?? []) as string[]).map(
            String
        );
        const m3uUpdateDate = m3uRowUpdateDate(playlist);
        const channels = playlist?.playlist?.items ?? [];
        const channelsByFavoriteId = new Map<string, Channel>();
        channels.forEach((channel) => {
            if (channel.url?.trim()) {
                channelsByFavoriteId.set(channel.url.trim(), channel);
            }
            if (channel.id?.trim()) {
                channelsByFavoriteId.set(channel.id.trim(), channel);
            }
        });

        const seenUrls = new Set<string>();
        return favoriteIds
            .map((favoriteId, index) => {
                const channel = channelsByFavoriteId.get(favoriteId.trim());
                if (!channel?.url || seenUrls.has(channel.url)) {
                    return null;
                }
                seenUrls.add(channel.url);
                const sourceItemId = channel.url?.trim() || channel.id?.trim();
                if (!sourceItemId) {
                    return null;
                }

                return {
                    uid: buildCollectionUid('m3u', meta._id, sourceItemId),
                    name: channel.name,
                    contentType: 'live' as const,
                    sourceType: 'm3u' as const,
                    playlistId: meta._id,
                    playlistName: meta.title || meta.filename || 'M3U',
                    logo: channel.tvg?.logo ?? null,
                    streamUrl: channel.url,
                    channelId: channel.id,
                    radio: channel.radio,
                    m3uChannel: channel,
                    m3uUpdateDate,
                    tvgId: channel.tvg?.id || channel.tvg?.name || channel.name,
                    addedAt: new Date(0).toISOString(),
                    position: index,
                } satisfies UnifiedCollectionItem;
            })
            .filter((channel) => channel !== null) as UnifiedCollectionItem[];
    }

    private async getXtreamAllFavorites(): Promise<UnifiedCollectionItem[]> {
        if (!this.electronActivityBridge) {
            const allMeta = await this.getAllMeta();
            const results: UnifiedCollectionItem[] = [];
            for (const meta of allMeta.filter(
                (p) => p._id && this.isXtreamPlaylist(p)
            )) {
                results.push(
                    ...(await this.getXtreamPlaylistFavorites(meta._id))
                );
            }
            return results;
        }

        try {
            const rows =
                (await this.dbService.getAllGlobalFavorites()) as XtreamFavoriteRow[];
            const metas = new Map(
                (await this.getAllMeta()).map((meta) => [meta._id, meta])
            );
            return rows.map((r) => ({
                ...this.mapXtreamRow(r),
                catalogDisabled: !normalizeXtreamContentTypes(
                    metas.get(r.playlist_id)?.xtreamContentTypes
                ).includes(xtreamContentType(r.type)),
            }));
        } catch {
            return [];
        }
    }

    private async getXtreamPlaylistFavorites(
        playlistId: string,
        strict = false
    ): Promise<UnifiedCollectionItem[]> {
        try {
            const meta = await this.getPlaylistMeta(playlistId, strict);
            if (!(await this.xtreamFavoritesBridge(playlistId))) {
                const rows = strict
                    ? await this.xtreamDataSource.getFavorites(
                          playlistId,
                          false,
                          true
                      )
                    : await this.xtreamDataSource.getFavorites(playlistId);
                return this.applyOrder(
                    rows.map((row) => ({
                        ...this.mapXtreamContentItem(
                            row,
                            playlistId,
                            meta?.title
                        ),
                        catalogDisabled:
                            this.runtime.supportsXtreamSqliteDataSource &&
                            !normalizeXtreamContentTypes(
                                meta?.xtreamContentTypes
                            ).includes(xtreamContentType(row.type)),
                    })),
                    await this.getSavedOrder()
                );
            }

            const rows = strict
                ? await this.dbService.getFavoritesOrThrow(playlistId)
                : await this.dbService.getFavorites(playlistId);
            return (rows as unknown as XtreamFavoriteRow[]).map((r) => ({
                ...this.mapXtreamRow(r),
                playlistId,
                playlistName: meta?.title || 'Xtream',
                catalogDisabled: !normalizeXtreamContentTypes(
                    meta?.xtreamContentTypes
                ).includes(xtreamContentType(r.type)),
            }));
        } catch (error) {
            if (strict) throw error;
            return [];
        }
    }

    private async resolveXtreamContentId(
        item: UnifiedCollectionItem
    ): Promise<number | null> {
        if (item.xtreamId == null) {
            return null;
        }

        const args: Parameters<DatabaseService['getContentByXtreamId']> = [
            item.xtreamId,
            item.playlistId,
            item.contentType,
        ];
        const categoryRowId = item.xtreamCategoryRowId ?? item.categoryId;
        if (this.isSqliteLive(item) && typeof categoryRowId === 'number') {
            args[4] = categoryRowId;
            args[6] = true;
        }
        if (!(await this.xtreamFavoritesBridge(item.playlistId))) {
            const content = await this.xtreamDataSource.getContentByXtreamId(
                ...args
            );
            if (content) return content.id;
            if (
                args[6] &&
                !(await this.xtreamDataSource.supportsPortableFavorites?.(
                    item.playlistId
                ))
            )
                return null;
            return item.xtreamId;
        }

        if (
            item.xtreamIdentity?.tmdbId != null ||
            item.xtreamIdentity?.releaseYear != null
        )
            args[3] = item.xtreamIdentity;
        const content = await this.dbService.getContentByXtreamId(...args);
        return content?.id ?? null;
    }

    private mapXtreamRow(row: XtreamFavoriteRow): UnifiedCollectionItem {
        const ct = xtreamContentType(row.type);
        return {
            uid: buildXtreamCollectionUid(row.playlist_id, ct, row.xtream_id),
            name: row.title,
            contentType: ct,
            sourceType: 'xtream',
            playlistId: row.playlist_id,
            playlistName: row.playlist_name ?? 'Xtream',
            logo: ct === 'live' ? (row.poster_url ?? null) : null,
            posterUrl: ct !== 'live' ? (row.poster_url ?? null) : null,
            xtreamId: row.xtream_id,
            categoryId: row.category_id ?? undefined,
            tvgId: ct === 'live' ? String(row.xtream_id) : undefined,
            rating: row.rating ?? undefined,
            tvArchive: row.tv_archive ?? null,
            tvArchiveDuration: row.tv_archive_duration ?? null,
            addedAt:
                normalizeStalkerDate(row.added_at) || new Date(0).toISOString(),
            position: row.position ?? 0,
            contentId: row.id ?? undefined,
            favoriteId: row.favorite_id,
            catalogStatus: row.catalog_status,
        };
    }

    private mapXtreamContentItem(
        item: XtreamFavoriteItem,
        playlistId: string,
        playlistName?: string
    ): UnifiedCollectionItem {
        const ct = xtreamContentType(item.type);
        return {
            uid: buildXtreamCollectionUid(playlistId, ct, item.xtream_id),
            name: item.title,
            contentType: ct,
            sourceType: 'xtream',
            playlistId,
            playlistName: playlistName ?? item.playlist_name ?? 'Xtream',
            logo: ct === 'live' ? (item.poster_url ?? null) : null,
            posterUrl: ct !== 'live' ? (item.poster_url ?? null) : null,
            xtreamId: item.xtream_id,
            categoryId: item.category_id ?? undefined,
            tvgId: ct === 'live' ? String(item.xtream_id) : undefined,
            rating: item.rating ?? undefined,
            tvArchive: item.tv_archive ?? null,
            tvArchiveDuration: item.tv_archive_duration ?? null,
            addedAt:
                normalizeStalkerDate(item.added_at ?? item.added) ||
                new Date(0).toISOString(),
            position: item.position ?? 0,
            contentId: item.id ?? undefined,
            favoriteId: item.favorite_id,
            catalogStatus: item.catalog_status,
            xtreamIdentity: {
                tmdbId: item.tmdb_id ?? undefined,
                releaseYear: item.release_year ?? undefined,
            },
        };
    }

    private async getStalkerAllFavorites(): Promise<UnifiedCollectionItem[]> {
        const allMeta = await this.getAllMeta();
        const results: UnifiedCollectionItem[] = [];
        for (const meta of allMeta.filter((p) => p._id && p.macAddress)) {
            results.push(...(await this.extractStalkerFavorites(meta)));
        }
        return results;
    }

    private async getStalkerPlaylistFavorites(
        id: string,
        strict: boolean
    ): Promise<UnifiedCollectionItem[]> {
        const meta = await this.getPlaylistMeta(id, strict);
        return meta ? this.extractStalkerFavorites(meta, strict) : [];
    }

    private async extractStalkerFavorites(
        meta: PlaylistMeta,
        strict = false
    ): Promise<UnifiedCollectionItem[]> {
        if (!strict && !meta.favorites?.length) return [];
        let playlist: Playlist | undefined;
        try {
            await this.playlistsService.preparePortalFavoriteActions();
            playlist = (await firstValueFrom(
                this.playlistsService.getPlaylistById(meta._id)
            )) as Playlist | undefined;
        } catch (error) {
            if (strict) throw error;
            return [];
        }
        if (strict && !playlist)
            throw new Error('Favorite source is unavailable');
        if (playlist) playlist = await this.favoriteSync.project(playlist);
        if (playlist) playlist = this.stalkerMetadata.project(playlist);
        const favs = Array.isArray(playlist?.favorites)
            ? playlist.favorites.filter(isStalkerItem)
            : [];
        const shared = this.favoriteSync.active();

        return favs.map((fav, index) => {
            const { kind, providerId, rowId } = stalkerFavoriteRowIdentity(
                fav,
                shared
            );
            const isRadio = kind === 'radio' || isStalkerRadioItem(fav);
            const ct =
                kind === 'live' || isRadio
                    ? 'live'
                    : extractStalkerItemType(fav);
            const stalkerId =
                providerId ?? extractStalkerItemId(fav, meta._id, index);
            const poster = extractStalkerItemPoster(fav) || null;
            return {
                uid: buildCollectionUid(
                    'stalker',
                    meta._id,
                    rowId ?? extractStalkerItemId(fav)
                ),
                name:
                    extractStalkerItemTitle(fav) ||
                    this.translate.instant(
                        'WORKSPACE.GLOBAL_FAVORITES.UNKNOWN_CHANNEL'
                    ),
                contentType: ct,
                sourceType: 'stalker' as const,
                playlistId: meta._id,
                playlistName:
                    meta.title ||
                    meta.filename ||
                    this.translate.instant(
                        'WORKSPACE.SHELL.STALKER_PORTAL'
                    ),
                logo: ct === 'live' ? poster : null,
                posterUrl: ct !== 'live' ? poster : null,
                tvgId: ct === 'live' ? stalkerId : undefined,
                radio: isRadio ? 'true' : undefined,
                stalkerId,
                stalkerCmd: fav.cmd,
                stalkerPortalUrl: playlist?.portalUrl ?? playlist?.url,
                stalkerMacAddress: playlist?.macAddress,
                categoryId: fav.category_id,
                stalkerItem: fav,
                addedAt:
                    normalizeStalkerDate(fav.added_at) ||
                    new Date(0).toISOString(),
                position: index,
            };
        });
    }

    private async getAllMeta(): Promise<PlaylistMeta[]> {
        return firstValueFrom(
            this.store
                .select(selectAllPlaylistsMeta)
                .pipe(map((m) => m as PlaylistMeta[]))
        );
    }

    private async getPlaylistMeta(
        id: string,
        required = false
    ): Promise<PlaylistMeta | undefined> {
        const meta = (await this.getAllMeta()).find((p) => p._id === id);
        if (required && !meta)
            throw new Error('Favorite source is unavailable');
        return meta;
    }

    private async getSavedOrder(): Promise<string[]> {
        const electron = window.electron;
        try {
            const raw =
                this.runtime.supportsAppStateStorage && electron
                    ? await electron.dbGetAppState(favoritesOrderKey())
                    : this.userDataStorage.getItem(favoritesOrderKey());
            return raw ? (JSON.parse(raw) as string[]) : [];
        } catch {
            return [];
        }
    }

    private async saveOrder(uidOrder: string[]): Promise<void> {
        const electron = window.electron;
        try {
            if (this.runtime.supportsAppStateStorage && electron)
                await electron.dbSetAppState(
                    favoritesOrderKey(),
                    JSON.stringify(uidOrder)
                );
            else
                this.userDataStorage.setItem(
                    favoritesOrderKey(),
                    JSON.stringify(uidOrder)
                );
        } catch {
            /* ignore */
        }
    }

    private async transformM3uFavorites(
        playlistId: string,
        transform: (currentFavorites: string[]) => string[]
    ): Promise<void> {
        const updatedPlaylist = await firstValueFrom(
            this.playlistsService.transformPlaylistFavorites(
                playlistId,
                (current) =>
                    transform(
                        current.filter(
                            (favorite): favorite is string =>
                                typeof favorite === 'string'
                        )
                    )
            )
        );
        this.store.dispatch(
            PlaylistActions.updatePlaylistMeta({
                persist: false,
                playlist: {
                    _id: playlistId,
                    favorites: updatedPlaylist.favorites,
                } as PlaylistMeta,
            })
        );
    }

    private applyOrder(
        items: UnifiedCollectionItem[],
        savedOrder: string[]
    ): UnifiedCollectionItem[] {
        if (!savedOrder.length) {
            return items.slice().sort((a, b) => {
                const pa = a.position ?? 0;
                const pb = b.position ?? 0;
                if (pa !== pb) return pa - pb;
                return (
                    new Date(b.addedAt ?? 0).getTime() -
                    new Date(a.addedAt ?? 0).getTime()
                );
            });
        }
        const orderMap = new Map(savedOrder.map((uid, i) => [uid, i]));
        const shared = this.favoriteSync.active();
        const historicalUid = (item: UnifiedCollectionItem) =>
            item.sourceType === 'stalker' && item.stalkerId
                ? buildCollectionUid(
                      'stalker',
                      item.playlistId,
                      item.stalkerItem
                          ? extractStalkerItemId(
                                item.stalkerItem as StalkerPortalItem
                            )
                          : item.stalkerId
                  )
                : undefined;
        const entries = items.map((item) => ({
            item,
            historical: historicalUid(item),
        }));
        const historicalCounts = new Map<string, number>();
        if (shared) {
            for (const { historical } of entries) {
                if (historical)
                    historicalCounts.set(
                        historical,
                        (historicalCounts.get(historical) ?? 0) + 1
                    );
            }
        }
        const ordered: UnifiedCollectionItem[] = [];
        const unordered: UnifiedCollectionItem[] = [];
        for (const { item, historical } of entries) {
            const pos =
                orderMap.get(item.uid) ??
                // A standalone legacy UID represented the whole same-ID group.
                (historical &&
                (!shared || historicalCounts.get(historical) === 1)
                    ? orderMap.get(historical)
                    : undefined);
            if (pos != null) {
                ordered.push({ ...item, position: pos });
            } else {
                unordered.push(item);
            }
        }
        ordered.sort((a, b) => (a.position ?? 0) - (b.position ?? 0));
        unordered.sort(
            (a, b) =>
                new Date(b.addedAt ?? 0).getTime() -
                new Date(a.addedAt ?? 0).getTime()
        );
        return [...ordered, ...unordered];
    }

    private buildXtreamPositionUpdates(items: UnifiedCollectionItem[]) {
        const updates: ElectronBridgeFavoriteReorderUpdate[] = [];
        for (const item of items) {
            if (
                item.sourceType === 'xtream' &&
                (item.favoriteId != null || item.contentId != null)
            ) {
                updates.push({
                    ...(item.favoriteId != null
                        ? { favorite_id: item.favoriteId }
                        : { content_id: item.contentId }),
                    playlist_id: item.playlistId,
                    position: updates.length,
                });
            }
        }

        return updates;
    }

    private groupItemsByPlaylist(
        items: UnifiedCollectionItem[]
    ): Map<string, UnifiedCollectionItem[]> {
        return items.reduce((groups, item) => {
            const group = groups.get(item.playlistId);
            if (group) {
                group.push(item);
            } else {
                groups.set(item.playlistId, [item]);
            }

            return groups;
        }, new Map<string, UnifiedCollectionItem[]>());
    }

    private isXtreamPlaylist(
        playlist: Pick<PlaylistMeta, 'serverUrl' | 'macAddress'>
    ): boolean {
        return Boolean(playlist.serverUrl) && !playlist.macAddress;
    }

    private get electronActivityBridge(): Window['electron'] | undefined {
        return activePersonalScope() === 'shared' &&
            !this.favoriteSync.active() &&
            this.runtime.supportsPortalActivityStorage
            ? window.electron
            : undefined;
    }

    private async xtreamFavoritesBridge(
        playlistId: string
    ): Promise<Window['electron'] | undefined> {
        if (
            activePersonalScope() !== 'shared' ||
            !this.runtime.supportsPortalActivityStorage
        )
            return;
        const portable =
            await this.xtreamDataSource.supportsPortableFavorites?.(playlistId);
        return !portable && activePersonalScope() === 'shared'
            ? window.electron
            : undefined;
    }
}
