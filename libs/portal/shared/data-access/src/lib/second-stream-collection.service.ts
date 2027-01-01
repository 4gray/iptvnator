import { inject, Injectable } from '@angular/core';
import type {
    CollectionContentType,
    UnifiedCollectionItem,
} from '@iptvnator/portal/shared/util';
import { XTREAM_DATA_SOURCE } from '@iptvnator/portal/xtream/data-access';
import {
    RuntimeCapabilitiesService,
    SourceActivityService,
} from '@iptvnator/services';
import { sourceSortName } from '@iptvnator/playlist/shared/util';
import type { SecondStreamCatalog } from './second-stream-catalog.service';
import {
    isStalkerSeriesItem,
    type PlaylistMeta,
} from '@iptvnator/shared/interfaces';
import { UnifiedFavoritesDataService } from './collection/unified-favorites-data.service';
import { UnifiedRecentDataService } from './collection/unified-recent-data.service';

export const SECOND_STREAM_HISTORY = 'recently-viewed';

@Injectable({ providedIn: 'root' })
export class SecondStreamCollectionService {
    private readonly favorites = inject(UnifiedFavoritesDataService);
    private readonly recent = inject(UnifiedRecentDataService);
    private readonly xtream = inject(XTREAM_DATA_SOURCE);
    private readonly runtime = inject(RuntimeCapabilitiesService);
    private readonly activity = inject(SourceActivityService);

    async rebindLiveCategory(
        item: UnifiedCollectionItem
    ): Promise<UnifiedCollectionItem> {
        const { xtreamId, xtreamCategoryRowId, playlistId } = item;
        if (!this.runtime.supportsXtreamSqliteDataSource) return item;
        if (!xtreamId || !xtreamCategoryRowId)
            return { ...item, categoryId: undefined };
        const [row, categories] = await Promise.all([
            this.xtream
                .getContentByXtreamId(
                    xtreamId,
                    playlistId,
                    'live',
                    undefined,
                    xtreamCategoryRowId,
                    undefined,
                    true
                )
                .catch(() => null),
            this.xtream.getAllCategories(playlistId, 'live').catch(() => []),
        ]);
        const categoryRowId = Number(row?.category_id);
        const category = categories.find((entry) => entry.id === categoryRowId);
        return {
            ...item,
            categoryId: category?.xtream_id,
            // Keep the preferred key so later requests still reject ambiguous moves.
            xtreamCategoryRowId:
                Number.isSafeInteger(categoryRowId) && categoryRowId > 0
                    ? categoryRowId
                    : xtreamCategoryRowId,
        };
    }

    async loadLiveCatalog(
        sourceId: string,
        metas: PlaylistMeta[],
        signal: AbortSignal,
        isAllowed: (item: UnifiedCollectionItem) => boolean
    ): Promise<SecondStreamCatalog> {
        const playlists = new Map(metas.map((p) => [p._id, p]));
        const sqliteSources = new Set(
            this.runtime.supportsXtreamSqliteDataSource
                ? metas
                      .filter((p) => p.serverUrl && !p.macAddress)
                      .map((p) => p._id)
                : []
        );
        const loadCollection = async () => {
            signal.throwIfAborted();
            const items = await this.load(sourceId, 'live', signal);
            return items
                .filter((item) => isAllowed(item))
                .map((item) => ({
                    item,
                    group: item.playlistId,
                    epgSourceUrls: playlists.get(item.playlistId)?.epgUrls,
                    catalogRevision:
                        item.sourceType === 'xtream' &&
                        sqliteSources.has(item.playlistId)
                            ? this.activity.liveCatalogRevision(item.playlistId)
                            : undefined,
                }));
        };
        const channels = await (sqliteSources.size
            ? this.activity.runWhenIdle([...sqliteSources], loadCollection)
            : loadCollection());
        return {
            groups: (sourceId
                ? []
                : [...new Set(channels.map((c) => c.group))]
            ).map((id) => {
                const playlist = playlists.get(id);
                return {
                    id,
                    name: playlist ? sourceSortName(playlist) : '',
                };
            }),
            channels,
        };
    }

    async load(
        scope: string,
        type: CollectionContentType,
        signal: AbortSignal
    ) {
        const rows =
            scope === SECOND_STREAM_HISTORY
                ? await this.recent.getRecentItems('all')
                : await this.favorites.getFavorites('all');
        signal.throwIfAborted();
        const items: UnifiedCollectionItem[] = [];
        for (const row of rows) {
            const contentType =
                row.sourceType === 'stalker' &&
                row.contentType === 'movie' &&
                isStalkerSeriesItem(
                    row.stalkerItem as Parameters<typeof isStalkerSeriesItem>[0]
                )
                    ? 'series'
                    : row.contentType;
            if (contentType === type && row.radio !== 'true') {
                items.push(
                    contentType === row.contentType
                        ? row
                        : { ...row, contentType }
                );
            }
        }
        if (!this.runtime.supportsXtreamSqliteDataSource) return items;
        const ids = new Set(
            items
                .filter((item) => item.sourceType === 'xtream')
                .map((item) => item.playlistId)
        );
        const categories = new Map(
            await Promise.all(
                [...ids].map(
                    async (id) =>
                        [
                            id,
                            new Map(
                                (
                                    await this.xtream.getAllCategories(
                                        id,
                                        type === 'movie' ? 'movies' : type
                                    )
                                ).map((category) => [
                                    String(category.id),
                                    category,
                                ])
                            ),
                        ] as const
                )
            )
        );
        signal.throwIfAborted();
        const normalized: UnifiedCollectionItem[] = [];
        for (const item of items) {
            if (item.sourceType !== 'xtream') {
                normalized.push(item);
                continue;
            }
            const category = categories
                .get(item.playlistId)
                ?.get(String(item.categoryId));
            if (!category?.hidden)
                normalized.push({
                    ...item,
                    categoryId: category?.xtream_id,
                    xtreamCategoryRowId:
                        type === 'live' ? category?.id : undefined,
                });
        }
        return normalized;
    }
}
