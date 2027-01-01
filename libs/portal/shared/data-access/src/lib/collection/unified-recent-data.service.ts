import { activePersonalScope } from '@iptvnator/services/profiles/active-scope';
import { stalkerFavoriteReference } from '@iptvnator/shared/interfaces/favorites-sync';
import {
    captureHistoryOwner,
    HISTORY_PLAYLIST_BRIDGE,
    XtreamHistoryOrder,
} from '@iptvnator/services/history-events';
import { sourceConnection } from '@iptvnator/services/source-sync/connection';
import { inject, Injectable } from '@angular/core';
import {
    buildStalkerRecentlyViewedPayload,
    stalkerSecondStreamType,
    StalkerCollectionMetadataService,
} from '@iptvnator/portal/stalker/data-access';
import {
    normalizeXtreamContentTypes,
    type ElectronBridgeRecentItemsBatchItem,
} from '@iptvnator/shared/interfaces';
import { Store } from '@ngrx/store';
import { PlaylistActions, selectAllPlaylistsMeta } from '@iptvnator/m3u-state';
import { firstValueFrom, map } from 'rxjs';
import {
    DatabaseService,
    PlaylistsService,
    RuntimeCapabilitiesService,
    SourceActivityService,
} from '@iptvnator/services';
import {
    Channel,
    extractStalkerItemId,
    extractStalkerItemPoster,
    extractStalkerItemTitle,
    extractStalkerItemType,
    isStalkerRadioItem,
    isM3uRecentlyViewedItem,
    M3uRecentlyViewedItem,
    normalizeStalkerDate,
    Playlist,
    PlaylistMeta,
    PlaylistRecentlyViewedItem,
    PlaylistRecentIdentity,
    PlaylistUpdateState,
    StalkerPortalItem,
} from '@iptvnator/shared/interfaces';
import {
    buildCollectionUid,
    buildXtreamCollectionUid,
    CollectionScope,
    UnifiedCollectionItem,
    xtreamContentType,
} from '@iptvnator/portal/shared/util';
import {
    XTREAM_DATA_SOURCE,
    XtreamRecentItem,
} from '@iptvnator/portal/xtream/data-access';
import { m3uRowUpdateDate } from './m3u-row-source.service';

type PlaylistWithChannels = Omit<Playlist, 'playlist'> & {
    readonly playlist?: { readonly items?: Channel[] };
};

function captureRecentSource(playlistId?: string): () => boolean {
    return captureHistoryOwner(
        sourceConnection()?.instanceId,
        playlistId,
        () => sourceConnection()?.instanceId,
        'history'
    );
}

@Injectable({ providedIn: 'root' })
export class UnifiedRecentDataService {
    private readonly stalkerMetadata = inject(StalkerCollectionMetadataService);
    private readonly history = inject(HISTORY_PLAYLIST_BRIDGE);
    private readonly store = inject(Store);
    private readonly dbService = inject(DatabaseService);
    private readonly playlistsService = inject(PlaylistsService);
    private readonly runtime = inject(RuntimeCapabilitiesService);
    private readonly historyOrder = inject(XtreamHistoryOrder);
    private readonly activity = inject(SourceActivityService);
    private readonly xtreamDataSource = inject(XTREAM_DATA_SOURCE);

    async getRecentItems(
        scope: CollectionScope,
        playlistId?: string,
        portalType?: string
    ): Promise<UnifiedCollectionItem[]> {
        if (scope === 'playlist' && playlistId) {
            return this.getPlaylistRecentItems(playlistId, portalType);
        }

        return this.getAllRecentItems();
    }

    async removeRecentItem(item: UnifiedCollectionItem): Promise<boolean> {
        if (item.sourceType === 'xtream') {
            const current = captureRecentSource(item.playlistId);
            const sqliteLive = this.isSqliteLive(item);
            const remove = async () => {
                if (!current()) return false;
                const target = await this.resolveRecentRemoval(item);
                if (!current() || !target) return false;

                if (this.hasPortalActivityStorage || 'liveXtreamId' in target) {
                    const removed =
                        'contentId' in target
                            ? await this.dbService.removeRecentItem(
                                  target.contentId,
                                  item.playlistId
                              )
                            : await this.dbService.removeRecentItemsBatch([
                                  target,
                              ]);
                    if (removed && sqliteLive)
                        window.dispatchEvent(
                            new Event('iptvnator-history-changed')
                        );
                    return removed && current();
                }
                await this.xtreamDataSource.removeRecentItem(
                    {
                        id: target.contentId,
                        type: item.contentType,
                        providerId: item.xtreamId,
                    },
                    item.playlistId
                );
                return current();
            };
            return this.runtime.supportsXtreamSqliteDataSource
                ? this.historyOrder.run(
                      item.playlistId,
                      remove,
                      sqliteLive ? item.playlistId : undefined
                  )
                : remove();
        }

        if (item.sourceType === 'm3u') {
            const updatedPlaylist = await firstValueFrom(
                this.playlistsService.removeFromM3uRecentlyViewed(
                    item.playlistId,
                    item.streamUrl ?? item.uid.split('::')[2]
                )
            );
            this.dispatchPlaylistRecentUpdate(item.playlistId, updatedPlaylist);
            return true;
        }

        const updatedPlaylist = await firstValueFrom(
            this.playlistsService.removeFromPortalRecentlyViewed(
                item.playlistId,
                item.stalkerItem ?? item.stalkerId ?? item.uid.split('::')[2]
            )
        );
        this.dispatchPlaylistRecentUpdate(item.playlistId, updatedPlaylist);
        return true;
    }

    /**
     * Bulk remove. Xtream items are batched into a single IPC call. m3u/stalker
     * items live in the playlist row's `recentlyViewed` JSON column, so we
     * group them by `playlistId` and do one read-filter-write per playlist —
     * a per-item Promise.all would race and clobber sibling deletions.
     */
    async removeRecentItemsBatch(
        items: UnifiedCollectionItem[]
    ): Promise<boolean> {
        if (items.length === 0) return true;

        const xtreamItems: UnifiedCollectionItem[] = [];
        const groupedByPlaylist = new Map<string, PlaylistRecentIdentity[]>();

        for (const item of items) {
            if (item.sourceType === 'xtream') {
                xtreamItems.push(item);
                continue;
            }

            const identity =
                item.sourceType === 'm3u'
                    ? (item.streamUrl ?? item.uid.split('::')[2])
                    : (item.stalkerItem ??
                      item.stalkerId ??
                      item.uid.split('::')[2]);

            if (!identity) {
                continue;
            }

            const existing = groupedByPlaylist.get(item.playlistId) ?? [];
            existing.push(identity);
            groupedByPlaylist.set(item.playlistId, existing);
        }

        const tasks: Promise<boolean | void>[] = [];

        if (xtreamItems.length > 0) {
            tasks.push(this.removeXtreamRecentItemsBatch(xtreamItems));
        }

        for (const [playlistId, identities] of groupedByPlaylist) {
            tasks.push(
                firstValueFrom(
                    this.playlistsService.removeFromPlaylistRecentlyViewedBatch(
                        playlistId,
                        identities
                    )
                ).then((updatedPlaylist) =>
                    this.dispatchPlaylistRecentUpdate(
                        playlistId,
                        updatedPlaylist
                    )
                )
            );
        }

        const results = await Promise.all(tasks);
        return results.every((removed) => removed !== false);
    }

    private async removeXtreamRecentItemsBatch(
        items: readonly UnifiedCollectionItem[]
    ): Promise<boolean> {
        const sources = new Map<string, () => boolean>();
        const liveSources = new Set<string>();
        for (const item of items) {
            if (!sources.has(item.playlistId))
                sources.set(
                    item.playlistId,
                    captureRecentSource(item.playlistId)
                );
            if (this.isSqliteLive(item)) liveSources.add(item.playlistId);
        }
        const remove = async () => {
            const rows: {
                item: UnifiedCollectionItem;
                target: ElectronBridgeRecentItemsBatchItem;
            }[] = [];
            for (const item of items) {
                if (!sources.get(item.playlistId)?.()) continue;
                const target = await this.resolveRecentRemoval(item);
                if (target) rows.push({ item, target });
            }
            const currentRows = rows.filter(({ item }) =>
                sources.get(item.playlistId)?.()
            );
            if (currentRows.length === 0) return false;
            const allRemoved = () =>
                currentRows.length === items.length &&
                [...sources.values()].every((current) => current());

            if (this.hasPortalActivityStorage) {
                const removed = await this.dbService.removeRecentItemsBatch(
                    currentRows.map(({ target }) => target)
                );
                if (removed && liveSources.size)
                    window.dispatchEvent(
                        new Event('iptvnator-history-changed')
                    );
                return removed && allRemoved();
            }
            const nativeTargets = currentRows
                .map(({ target }) => target)
                .filter((target) => 'liveXtreamId' in target);
            const [nativeRemoved, ...removed] = await Promise.all([
                nativeTargets.length === 0 ||
                    this.dbService.removeRecentItemsBatch(nativeTargets),
                ...currentRows.map(async ({ item, target }) => {
                    if (!('contentId' in target)) return true;
                    await this.xtreamDataSource.removeRecentItem(
                        {
                            id: target.contentId,
                            type: item.contentType,
                            providerId: item.xtreamId,
                        },
                        item.playlistId
                    );
                    return true;
                }),
            ]);
            if (nativeRemoved && nativeTargets.length)
                window.dispatchEvent(new Event('iptvnator-history-changed'));
            return nativeRemoved && removed.every(Boolean) && allRemoved();
        };

        return this.runtime.supportsXtreamSqliteDataSource
            ? this.historyOrder.run(
                  [...sources.keys()],
                  remove,
                  liveSources.size ? [...liveSources] : undefined
              )
            : remove();
    }

    async clearRecentItems(
        scope: CollectionScope,
        playlistId?: string
    ): Promise<void> {
        const sourceId = scope === 'playlist' && playlistId ? playlistId : null;
        const current = captureRecentSource(sourceId ?? undefined);
        const clear = () => this.clearRecentHistory(sourceId, current);
        if (!this.runtime.supportsXtreamSqliteDataSource) return clear();
        if (sourceId) return this.historyOrder.run(sourceId, clear, sourceId);
        return this.historyOrder.run(null, async () => {
            if (!current()) return;
            const sources = (await this.getAllMeta())
                .filter((source) => source._id && this.isXtreamPlaylist(source))
                .map((source) => source._id);
            await this.activity.runWhenIdle(sources, clear);
        });
    }

    private async clearRecentHistory(
        playlistId: string | null,
        current: () => boolean
    ): Promise<void> {
        if (!current()) return;
        if (playlistId) {
            if (this.hasPortalActivityStorage) {
                await this.dbService.clearPlaylistRecentItems(playlistId);
            } else {
                await this.xtreamDataSource.clearRecentItems(playlistId);
            }
            if (!current()) return;
            const updatedPlaylist = await firstValueFrom(
                this.playlistsService.clearPlaylistRecentlyViewed(playlistId)
            );
            this.dispatchPlaylistRecentUpdate(playlistId, updatedPlaylist);
            return;
        }

        if (this.hasPortalActivityStorage) {
            await this.dbService.clearGlobalRecentlyViewed();
        } else {
            const allMeta = await this.getAllMeta();
            await Promise.all(
                allMeta
                    .filter((playlist) => playlist._id)
                    .filter((playlist) => this.isXtreamPlaylist(playlist))
                    .map((playlist) =>
                        current()
                            ? this.xtreamDataSource.clearRecentItems(
                                  playlist._id
                              )
                            : undefined
                    )
            );
        }
        const playlists = (await firstValueFrom(
            this.playlistsService.getAllPlaylists()
        )) as Playlist[];

        await Promise.all(
            playlists.map(async (playlist) => {
                if (
                    current() &&
                    this.isPlaylistBackedRecentPlaylist(playlist)
                ) {
                    const updatedPlaylist = await firstValueFrom(
                        this.playlistsService.clearPlaylistRecentlyViewed(
                            playlist._id
                        )
                    );
                    this.dispatchPlaylistRecentUpdate(
                        playlist._id,
                        updatedPlaylist
                    );
                }
            })
        );
    }

    async recordLivePlayback(
        item: UnifiedCollectionItem
    ): Promise<UnifiedCollectionItem> {
        return this.recordPlayback(item);
    }

    async recordPlayback(
        item: UnifiedCollectionItem
    ): Promise<UnifiedCollectionItem> {
        const viewedAt = new Date().toISOString();

        if (item.sourceType === 'm3u') {
            if (!item.streamUrl) {
                return item;
            }

            const updatedPlaylist = await firstValueFrom(
                this.playlistsService.addM3uRecentlyViewed(item.playlistId, {
                    source: 'm3u',
                    id: item.streamUrl,
                    url: item.streamUrl,
                    title: item.name?.trim() || item.streamUrl,
                    channel_id: item.channelId,
                    poster_url: item.logo ?? undefined,
                    tvg_id: item.tvgId,
                    tvg_name: item.name,
                    category_id: 'live',
                    added_at: viewedAt,
                } satisfies M3uRecentlyViewedItem)
            );

            this.dispatchPlaylistRecentUpdate(item.playlistId, updatedPlaylist);

            return {
                ...item,
                viewedAt,
            };
        }

        if (item.sourceType === 'xtream') {
            const sqliteLive = this.isSqliteLive(item);
            const current = captureRecentSource(item.playlistId);
            const write = () =>
                this.recordXtreamPlayback(item, viewedAt, current);
            return this.runtime.supportsXtreamSqliteDataSource
                ? this.historyOrder.run(
                      item.playlistId,
                      write,
                      sqliteLive ? item.playlistId : undefined
                  )
                : write();
        }

        const stalkerItem =
            (item.stalkerItem as StalkerPortalItem | undefined) ?? {};
        const type =
            item.contentType === 'live' ? 'itv' : stalkerSecondStreamType(item);
        const entry = buildStalkerRecentlyViewedPayload(
            {
                ...stalkerItem,
                id:
                    item.stalkerId ??
                    extractStalkerItemId(stalkerItem) ??
                    item.uid.split('::')[2],
                cmd: item.stalkerCmd ?? stalkerItem.cmd,
                cover:
                    stalkerItem.cover ??
                    item.logo ??
                    item.posterUrl ??
                    undefined,
                logo:
                    stalkerItem.logo ??
                    item.logo ??
                    item.posterUrl ??
                    undefined,
                title: item.name,
                name: stalkerItem.name ?? item.name,
                o_name: stalkerItem.o_name ?? item.name,
                ...(type === 'itv'
                    ? { category_id: 'itv' }
                    : { category_id: item.categoryId }),
            },
            type
        );
        const updatedPlaylist = await firstValueFrom(
            this.playlistsService.addPortalRecentlyViewed(
                item.playlistId,
                entry
            )
        );
        this.dispatchPlaylistRecentUpdate(item.playlistId, updatedPlaylist);

        return {
            ...item,
            viewedAt,
        };
    }

    private async getAllRecentItems(): Promise<UnifiedCollectionItem[]> {
        const [xtream, m3u, stalker] = await Promise.all([
            this.getXtreamGlobalRecent(),
            this.getM3uGlobalRecent(),
            this.getStalkerGlobalRecent(),
        ]);

        return [...xtream, ...m3u, ...stalker].sort(
            (a, b) =>
                new Date(b.viewedAt ?? 0).getTime() -
                new Date(a.viewedAt ?? 0).getTime()
        );
    }

    private async getPlaylistRecentItems(
        playlistId: string,
        portalType?: string
    ): Promise<UnifiedCollectionItem[]> {
        if (portalType === 'xtream') {
            return this.getXtreamPlaylistRecent(playlistId);
        }

        if (portalType === 'stalker') {
            return this.getStalkerPlaylistRecent(playlistId);
        }

        return this.getM3uPlaylistRecent(playlistId);
    }

    private get hasPortalActivityStorage(): boolean {
        return (
            activePersonalScope() === 'shared' &&
            this.runtime.supportsPortalActivityStorage &&
            !this.history.active()
        );
    }

    private async getXtreamGlobalRecent(): Promise<UnifiedCollectionItem[]> {
        if (!this.hasPortalActivityStorage) {
            const allMeta = await this.getAllMeta();
            const results: UnifiedCollectionItem[] = [];
            for (const meta of allMeta.filter(
                (playlist) => playlist._id && this.isXtreamPlaylist(playlist)
            )) {
                results.push(...(await this.getXtreamPlaylistRecent(meta._id)));
            }
            return results;
        }

        try {
            const rows = await this.dbService.getGlobalRecentlyViewed();
            const metas = new Map(
                (await this.getAllMeta()).map((meta) => [meta._id, meta])
            );
            return (rows || []).map((row) => ({
                catalogDisabled: !normalizeXtreamContentTypes(
                    metas.get(row.playlist_id)?.xtreamContentTypes
                ).includes(xtreamContentType(row.type)),
                uid: buildXtreamCollectionUid(
                    row.playlist_id,
                    xtreamContentType(row.type),
                    row.xtream_id
                ),
                name: row.title,
                contentType: xtreamContentType(row.type),
                sourceType: 'xtream' as const,
                playlistId: row.playlist_id,
                playlistName: row.playlist_name ?? 'Xtream',
                logo: row.type === 'live' ? (row.poster_url ?? null) : null,
                posterUrl:
                    row.type !== 'live' ? (row.poster_url ?? null) : null,
                xtreamId: row.xtream_id,
                categoryId: row.category_id,
                tvgId: row.type === 'live' ? String(row.xtream_id) : undefined,
                tvArchive: row.tv_archive ?? null,
                tvArchiveDuration: row.tv_archive_duration ?? null,
                contentId: row.id,
                viewedAt: normalizeStalkerDate(row.viewed_at),
            }));
        } catch {
            return [];
        }
    }

    private async getXtreamPlaylistRecent(
        playlistId: string
    ): Promise<UnifiedCollectionItem[]> {
        try {
            const meta = await this.getPlaylistMeta(playlistId);
            if (!this.hasPortalActivityStorage) {
                const rows =
                    await this.xtreamDataSource.getRecentItems(playlistId);
                return rows.map((row) =>
                    this.mapXtreamContentItem(row, playlistId, meta)
                );
            }

            const rows = await this.dbService.getRecentItems(playlistId);
            return (rows || []).map((row) => ({
                catalogDisabled: !normalizeXtreamContentTypes(
                    meta?.xtreamContentTypes
                ).includes(xtreamContentType(row.type)),
                uid: buildXtreamCollectionUid(
                    playlistId,
                    xtreamContentType(row.type),
                    row.xtream_id
                ),
                name: row.title,
                contentType: xtreamContentType(row.type),
                sourceType: 'xtream' as const,
                playlistId,
                playlistName: meta?.title || 'Xtream',
                logo: row.type === 'live' ? (row.poster_url ?? null) : null,
                posterUrl:
                    row.type !== 'live' ? (row.poster_url ?? null) : null,
                xtreamId: row.xtream_id,
                categoryId: row.category_id,
                tvgId: row.type === 'live' ? String(row.xtream_id) : undefined,
                tvArchive: row.tv_archive ?? null,
                tvArchiveDuration: row.tv_archive_duration ?? null,
                contentId: row.id,
                viewedAt: normalizeStalkerDate(row.viewed_at),
            }));
        } catch {
            return [];
        }
    }

    private async recordXtreamPlayback(
        item: UnifiedCollectionItem,
        viewedAt: string,
        current: () => boolean
    ): Promise<UnifiedCollectionItem> {
        if (!current()) return item;
        const playedContent = {
            title: item.name,
            posterUrl: item.logo ?? item.posterUrl ?? undefined,
            categoryId: item.categoryId,
            ...item.xtreamIdentity,
        };
        const contentId = await this.resolveRecentRowId(item);
        if (!current()) return item;

        if (contentId != null) {
            const storeConfirmationTime =
                this.runtime.supportsXtreamSqliteDataSource;
            if (this.hasPortalActivityStorage) {
                const args: Parameters<DatabaseService['addRecentItem']> = [
                    contentId,
                    item.playlistId,
                ];
                if (storeConfirmationTime) args[3] = viewedAt;
                await this.dbService.addRecentItem(...args);
            } else {
                await this.xtreamDataSource.addRecentItem(
                    {
                        id: contentId,
                        type: item.contentType,
                        providerId: item.xtreamId,
                    },
                    item.playlistId,
                    undefined,
                    playedContent,
                    ...(storeConfirmationTime ? ([viewedAt] as const) : [])
                );
            }
        } else if (this.isSqliteLive(item) && item.xtreamId != null) {
            if (activePersonalScope() !== 'shared') return item;
            const retained = await this.dbService.deferLiveHistory(
                item.playlistId,
                {
                    xtreamId: item.xtreamId,
                    viewedAt,
                    liveCategoryXtreamId:
                        item.xtreamCategoryRowId !== undefined &&
                        typeof item.categoryId === 'number'
                            ? item.categoryId
                            : undefined,
                    categoryRowId:
                        item.xtreamCategoryRowId ??
                        (typeof item.categoryId === 'number'
                            ? item.categoryId
                            : undefined),
                }
            );
            if (!retained) return item;
        }

        return {
            ...item,
            contentId:
                this.runtime.supportsXtreamSqliteDataSource &&
                !this.hasPortalActivityStorage
                    ? item.contentId
                    : (contentId ?? item.contentId),
            viewedAt,
        };
    }

    private isSqliteLive(item: UnifiedCollectionItem): boolean {
        return (
            item.contentType === 'live' &&
            this.runtime.supportsXtreamSqliteDataSource
        );
    }

    private async resolveRecentRemoval(
        item: UnifiedCollectionItem
    ): Promise<ElectronBridgeRecentItemsBatchItem | null> {
        const contentId = await this.resolveRecentRowId(item);
        if (
            activePersonalScope() === 'shared' &&
            this.isSqliteLive(item) &&
            this.runtime.supportsXtreamStartupRefresh &&
            item.xtreamId != null &&
            Number.isSafeInteger(item.xtreamId) &&
            item.xtreamId > 0 &&
            (contentId == null ||
                this.hasPortalActivityStorage ||
                !(await this.xtreamDataSource.supportsPortableHistory?.(
                    item.playlistId
                )))
        )
            return { liveXtreamId: item.xtreamId, playlistId: item.playlistId };
        return contentId == null
            ? null
            : { contentId, playlistId: item.playlistId };
    }

    private async resolveRecentRowId(
        item: UnifiedCollectionItem
    ): Promise<number | null> {
        if (this.isSqliteLive(item) && item.xtreamId != null)
            return this.resolveXtreamContentId(item);
        return item.contentId ?? this.resolveXtreamContentId(item);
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
        if (!this.hasPortalActivityStorage) {
            const content = await this.xtreamDataSource.getContentByXtreamId(
                ...args
            );
            if (content) return content.id;
            if (
                this.isSqliteLive(item) &&
                !(await this.xtreamDataSource.supportsPortableHistory?.(
                    item.playlistId
                ))
            )
                return null;
            return item.xtreamId;
        }

        const content = await this.dbService.getContentByXtreamId(...args);
        return content?.id ?? null;
    }

    private mapXtreamContentItem(
        item: XtreamRecentItem,
        playlistId: string,
        meta?: PlaylistMeta
    ): UnifiedCollectionItem {
        const contentType = xtreamContentType(item.type);

        return {
            uid: buildXtreamCollectionUid(
                playlistId,
                contentType,
                item.xtream_id
            ),
            name: item.title,
            catalogDisabled:
                this.runtime.supportsXtreamSqliteDataSource &&
                !normalizeXtreamContentTypes(meta?.xtreamContentTypes).includes(
                    contentType
                ),
            catalogStatus: item.catalog_status,
            xtreamIdentity: {
                tmdbId: item.tmdb_id ?? undefined,
                releaseYear: item.release_year ?? undefined,
            },
            contentType,
            sourceType: 'xtream',
            playlistId,
            playlistName: meta?.title ?? item.playlist_name ?? 'Xtream',
            logo: contentType === 'live' ? (item.poster_url ?? null) : null,
            posterUrl:
                contentType !== 'live' ? (item.poster_url ?? null) : null,
            xtreamId: item.xtream_id,
            categoryId: item.category_id,
            tvgId: contentType === 'live' ? String(item.xtream_id) : undefined,
            tvArchive: item.tv_archive ?? null,
            tvArchiveDuration: item.tv_archive_duration ?? null,
            contentId: item.id ?? undefined,
            viewedAt: normalizeStalkerDate(item.viewed_at),
        };
    }

    private async getM3uGlobalRecent(): Promise<UnifiedCollectionItem[]> {
        const allMeta = await this.getAllMeta();
        const results: UnifiedCollectionItem[] = [];

        for (const meta of allMeta.filter((playlist) =>
            this.isM3uPlaylist(playlist)
        )) {
            results.push(...(await this.extractM3uRecent(meta)));
        }

        return results;
    }

    private async getM3uPlaylistRecent(
        playlistId: string
    ): Promise<UnifiedCollectionItem[]> {
        const meta = await this.getPlaylistMeta(playlistId);
        return meta ? this.extractM3uRecent(meta) : [];
    }

    private async getStalkerGlobalRecent(): Promise<UnifiedCollectionItem[]> {
        const allMeta = await this.getAllMeta();
        const results: UnifiedCollectionItem[] = [];

        for (const meta of allMeta.filter((playlist) =>
            Boolean(playlist.macAddress)
        )) {
            results.push(...(await this.extractStalkerRecent(meta)));
        }

        return results;
    }

    private async getStalkerPlaylistRecent(
        playlistId: string
    ): Promise<UnifiedCollectionItem[]> {
        const meta = await this.getPlaylistMeta(playlistId);
        return meta ? this.extractStalkerRecent(meta) : [];
    }

    private async extractM3uRecent(
        meta: PlaylistMeta
    ): Promise<UnifiedCollectionItem[]> {
        let recentItems = this.sortRecentItems(meta.recentlyViewed).filter(
            isM3uRecentlyViewedItem
        );

        if (recentItems.length === 0 && !this.history.active()) {
            return [];
        }

        let playlist: PlaylistWithChannels | undefined;
        try {
            playlist = (await firstValueFrom(
                this.playlistsService.getPlaylistById(meta._id)
            )) as PlaylistWithChannels | undefined;
            if (this.history.active() && playlist) {
                playlist = await this.history.project(playlist);
                recentItems = this.sortRecentItems(
                    playlist.recentlyViewed
                ).filter(isM3uRecentlyViewedItem);
            }
        } catch {
            return [];
        }

        const m3uUpdateDate = m3uRowUpdateDate(playlist);
        const channels = playlist?.playlist?.items ?? [];
        const channelsByUrl = new Map<string, Channel>(
            channels
                .filter((channel) => channel.url?.trim())
                .map((channel) => [channel.url.trim(), channel] as const)
        );
        const channelsById = new Map<string, Channel>(
            channels
                .filter((channel) => channel.id?.trim())
                .map((channel) => [channel.id.trim(), channel] as const)
        );
        const seenUrls = new Set<string>();

        return recentItems
            .map((recentItem) => {
                const channel =
                    channelsByUrl.get(recentItem.url.trim()) ||
                    (recentItem.channel_id
                        ? channelsById.get(String(recentItem.channel_id).trim())
                        : undefined);
                const fallbackSourceId =
                    recentItem.url?.trim() ||
                    String(recentItem.channel_id ?? '').trim();

                if (!channel?.url || seenUrls.has(channel.url)) {
                    return null;
                }

                seenUrls.add(channel.url);

                return {
                    uid: buildCollectionUid(
                        'm3u',
                        meta._id,
                        fallbackSourceId || channel.url || channel.id
                    ),
                    name:
                        recentItem.title?.trim() ||
                        channel.name ||
                        recentItem.tvg_name?.trim() ||
                        recentItem.url,
                    contentType: 'live' as const,
                    sourceType: 'm3u' as const,
                    playlistId: meta._id,
                    playlistName: meta.title || meta.filename || 'M3U',
                    logo: channel.tvg?.logo ?? recentItem.poster_url ?? null,
                    streamUrl: channel.url,
                    channelId: channel.id,
                    radio: channel.radio,
                    m3uChannel: channel,
                    m3uUpdateDate,
                    tvgId:
                        channel.tvg?.id ||
                        recentItem.tvg_id ||
                        recentItem.tvg_name ||
                        channel.tvg?.name ||
                        channel.name,
                    categoryId: recentItem.category_id,
                    viewedAt: normalizeStalkerDate(recentItem.added_at),
                } satisfies UnifiedCollectionItem;
            })
            .filter((item) => item !== null) as UnifiedCollectionItem[];
    }

    private async extractStalkerRecent(
        meta: PlaylistMeta
    ): Promise<UnifiedCollectionItem[]> {
        let recentItems = this.sortRecentItems(meta.recentlyViewed).filter(
            (item): item is StalkerPortalItem => !isM3uRecentlyViewedItem(item)
        );

        if (recentItems.length === 0 && !this.history.active()) {
            return [];
        }

        let playlist: Playlist | undefined;
        try {
            playlist = (await firstValueFrom(
                this.playlistsService.getPlaylistById(meta._id)
            )) as Playlist | undefined;
            if (this.history.active() && playlist) {
                playlist = await this.history.project(playlist);
                recentItems = this.sortRecentItems(
                    playlist.recentlyViewed
                ).filter(
                    (item): item is StalkerPortalItem =>
                        !isM3uRecentlyViewedItem(item)
                );
            }
        } catch {
            return [];
        }

        return recentItems.map((original, index) => {
            const item = playlist
                ? this.stalkerMetadata.item(playlist, original)
                : original;
            const stalkerId = extractStalkerItemId(item, meta._id, index);
            const contentType = extractStalkerItemType(item);
            const isRadio = isStalkerRadioItem(item);
            const imageUrl = extractStalkerItemPoster(item) || null;

            return {
                // Typed, like synced history: Stalker numbers live and VOD
                // separately, so a channel and a movie can share an id and
                // both be recent rows.
                uid: buildCollectionUid(
                    'stalker',
                    meta._id,
                    JSON.stringify(stalkerFavoriteReference(item) ?? stalkerId)
                ),
                name: extractStalkerItemTitle(item),
                contentType,
                sourceType: 'stalker' as const,
                playlistId: meta._id,
                playlistName: meta.title || meta.filename || 'Stalker Portal',
                logo: contentType === 'live' ? imageUrl : null,
                posterUrl: contentType !== 'live' ? imageUrl : null,
                tvgId: contentType === 'live' ? stalkerId : undefined,
                radio: isRadio ? 'true' : undefined,
                stalkerId,
                stalkerCmd: item.cmd,
                stalkerPortalUrl: playlist?.portalUrl ?? playlist?.url,
                stalkerMacAddress: playlist?.macAddress,
                categoryId: item.category_id,
                stalkerItem: item,
                viewedAt: normalizeStalkerDate(item.added_at),
            } satisfies UnifiedCollectionItem;
        });
    }

    private async getPlaylistMeta(
        id: string
    ): Promise<PlaylistMeta | undefined> {
        return (await this.getAllMeta()).find(
            (playlist) => playlist._id === id
        );
    }

    private async getAllMeta(): Promise<PlaylistMeta[]> {
        return firstValueFrom(
            this.store
                .select(selectAllPlaylistsMeta)
                .pipe(map((playlists) => playlists as PlaylistMeta[]))
        );
    }

    private sortRecentItems(
        items: PlaylistMeta['recentlyViewed']
    ): PlaylistRecentlyViewedItem[] {
        if (!Array.isArray(items)) {
            return [];
        }

        return [...items].sort(
            (a, b) =>
                new Date(normalizeStalkerDate(b.added_at ?? '')).getTime() -
                new Date(normalizeStalkerDate(a.added_at ?? '')).getTime()
        );
    }

    private dispatchPlaylistRecentUpdate(
        playlistId: string,
        updatedPlaylist: Partial<Pick<Playlist, 'recentlyViewed'>> | undefined
    ): void {
        this.store.dispatch(
            PlaylistActions.updatePlaylistMeta({
                persist: false,
                playlist: {
                    _id: playlistId,
                    recentlyViewed: updatedPlaylist?.recentlyViewed ?? [],
                    updateState: PlaylistUpdateState.UPDATED,
                } as PlaylistMeta,
            })
        );
    }

    private isM3uPlaylist(
        playlist: Pick<PlaylistMeta, 'serverUrl' | 'macAddress'>
    ): boolean {
        return !playlist.serverUrl && !playlist.macAddress;
    }

    private isXtreamPlaylist(
        playlist: Pick<PlaylistMeta, 'serverUrl' | 'macAddress'>
    ): boolean {
        return Boolean(playlist.serverUrl) && !playlist.macAddress;
    }

    private isPlaylistBackedRecentPlaylist(
        playlist: Pick<PlaylistMeta, 'serverUrl' | 'macAddress'>
    ): boolean {
        return Boolean(playlist.macAddress) || this.isM3uPlaylist(playlist);
    }
}
