import type { Injector } from '@angular/core';
import {
    loadCategorySelectionRuntime,
    PlaylistsService,
    type ParentalLockService,
} from '@iptvnator/services';
import {
    channelHiddenTest,
    foldSearchText,
    type XtreamCategory,
} from '@iptvnator/shared/interfaces';
import { firstValueFrom } from 'rxjs';
import type {
    CategoryType,
    StreamType,
    XtreamApiService,
} from '../services/xtream-api.service';
import type {
    DbCategoryType,
    XtreamCategoryFromDb,
    XtreamPlaylistData,
    XtreamContentItem,
} from './xtream-data-source.interface';
import type { XtreamCachedContentItem } from './pwa-cached-content';
import { createXtreamChannelIdentifier } from '../stores/features/xtream-channel-visibility';
import { dbCategoryType, canonicalCategoryId } from './pwa-category-identity';
interface PwaCatalogContext {
    injector: Injector;
    parentalLock: ParentalLockService;
    apiService: XtreamApiService;
    categoryCache: Map<string, XtreamCategory[]>;
    contentCache: Map<string, XtreamCachedContentItem[]>;
    getPlaylist: (id: string) => Promise<XtreamPlaylistData | null>;
    withheldCategoryIds: (
        id: string,
        type: CategoryType | StreamType
    ) => ReadonlySet<string>;
    hiddenCategoryIds: (id: string, type: DbCategoryType) => Set<string>;
}
async function hiddenChannelTest(
    deps: PwaCatalogContext,
    playlistId: string
): Promise<((item: XtreamCachedContentItem) => boolean) | null> {
    try {
        const playlists = deps.injector.get(PlaylistsService);
        const playlist = await firstValueFrom(
            playlists.getPlaylistById(playlistId)
        );
        const isHidden = channelHiddenTest(playlist?.channelVisibility);
        // The provider's own category ids: no category rows to look up.
        const identify = createXtreamChannelIdentifier([]);
        return isHidden && ((item) => isHidden(identify(item)));
    } catch {
        // Search still works with storage blocked, like browsing does.
        return null;
    }
}

export async function visibleCatalogRows<
    T extends { category_id?: string | number },
>(
    deps: PwaCatalogContext,
    requireScope: () => void,
    playlistId: string,
    type: CategoryType | StreamType,
    items: T[],
    excludeHidden = true
): Promise<T[]> {
    const runtime = await loadCategorySelectionRuntime();
    requireScope();
    const selection = await runtime?.linkedCategorySelection(deps.injector, {
        sourceId: playlistId,
        provider: 'xtream',
        section: type === 'vod' ? 'movie' : type,
    });
    requireScope();
    const selected =
        runtime && selection && runtime.compileCategorySelection(selection);
    const locked = deps.withheldCategoryIds(playlistId, type);
    const hidden =
        !selected && excludeHidden
            ? deps.hiddenCategoryIds(playlistId, dbCategoryType(type))
            : undefined;
    requireScope();
    if (!selected && locked.size === 0 && !hidden?.size) return items;
    return items.filter((item) => {
        const id = canonicalCategoryId(item.category_id);
        return (
            !locked.has(id) &&
            (selected
                ? selected(
                      item.category_id == null
                          ? undefined
                          : String(item.category_id)
                  )
                : !hidden?.has(id))
        );
    });
}

/**
 * Editor candidates include hidden and locked categories. Generic
 * catalog reads apply visibility to the raw session cache.
 */
export async function getAllCategories(
    deps: PwaCatalogContext,
    requireScope: () => void,
    playlistId: string,
    type: DbCategoryType
): Promise<XtreamCategoryFromDb[]> {
    const categoryType: CategoryType = type === 'movies' ? 'vod' : type;
    const cacheKey = `${playlistId}-${categoryType}-categories`;
    let categories = deps.categoryCache.get(cacheKey);
    if (!categories) {
        const playlist = await deps.getPlaylist(playlistId);
        requireScope();
        if (!playlist) {
            return [];
        }
        categories = await deps.apiService.getCategories(
            {
                serverUrl: playlist.serverUrl,
                username: playlist.username,
                password: playlist.password,
                userAgent: playlist.userAgent?.trim() || undefined,
            },
            categoryType
        );
        requireScope();
        deps.categoryCache.set(cacheKey, categories);
    }
    const locked = new Set(deps.parentalLock.lockedXtreamIds(playlistId, type));
    const hidden = deps.hiddenCategoryIds(playlistId, type);
    const rows: XtreamCategoryFromDb[] = [];
    for (const category of categories) {
        const xtreamId = Number(category.category_id);
        if (
            !canonicalCategoryId(category.category_id) ||
            !Number.isFinite(xtreamId)
        ) {
            continue;
        }
        rows.push({
            id: xtreamId,
            name: category.category_name,
            playlist_id: playlistId,
            type,
            xtream_id: xtreamId,
            ...(String(category.category_id) !== String(xtreamId)
                ? { rawCategoryId: String(category.category_id) }
                : {}),
            hidden: hidden.has(String(xtreamId)),
            locked: locked.has(xtreamId),
        });
    }
    requireScope();
    return rows;
}

export async function searchContent(
    deps: PwaCatalogContext,
    requireScope: () => void,
    playlistId: string,
    searchTerm: string,
    types: string[],
    excludeHidden?: boolean
): Promise<XtreamContentItem[]> {
    const results: XtreamCachedContentItem[] = [];
    const searchLower = foldSearchText(searchTerm);
    const isChannelHidden =
        excludeHidden && types.includes('live')
            ? await hiddenChannelTest(deps, playlistId)
            : null;

    requireScope();
    for (const type of types) {
        const cacheKey = `${playlistId}-${type}-content`;
        // Same lock boundary as the catalog read: a search must not
        // surface rows the category list withholds.
        const content = await visibleCatalogRows(
            deps,
            requireScope,
            playlistId,
            type as StreamType,
            deps.contentCache.get(cacheKey) || [],
            excludeHidden
        );

        requireScope();
        const filtered = content.filter((item) => {
            if (type === 'live' && isChannelHidden?.(item)) return false;
            const title =
                item.name || item.title || item.stream_display_name || '';
            return foldSearchText(title).includes(searchLower);
        });

        results.push(...filtered);
    }

    requireScope();
    return results as XtreamContentItem[];
}
