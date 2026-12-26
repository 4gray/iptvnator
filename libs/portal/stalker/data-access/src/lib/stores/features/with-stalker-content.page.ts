import { patchState } from '@ngrx/signals';
import type { CatalogGenreKey } from '@iptvnator/portal/shared/util';
import { type PlaylistMeta } from '@iptvnator/shared/interfaces';
import { StalkerContentItem } from '../../models';
import { StalkerContentTypes } from '../../stalker-content-types';
import { StalkerContentType } from '../stalker-store.contracts';
import {
    filterItvChannelsByGenre,
    toStalkerContentItem,
    withoutWithheldStalkerItems,
} from '../utils';
import {
    activeStalkerGenre,
    publishGenreTexts,
    stalkerGenreScope,
} from './with-stalker-content.genres';
import {
    isListedByCopy,
    requestStalkerContentPage,
} from './with-stalker-content.local';
import { publishStalkerContentPage } from './with-stalker-content.publish';
import {
    catalogSortBy,
    StalkerContentRuntime,
} from './with-stalker-content.runtime';
import {
    buildEmptyContentPatch,
    getCategoriesByType,
    stalkerPlaylistKey,
    withheldStalkerCategoryIds,
} from './with-stalker-content.state';

export interface StalkerContentParams {
    contentType: StalkerContentType;
    category: string | null | undefined;
    search: string;
    sortBy: string | null;
    /** The genre the list is narrowed to, by the local copy only. */
    genre?: CatalogGenreKey | null;
    pageIndex: number;
    currentPlaylist: PlaylistMeta | undefined;
    itvCacheVersion: number;
    availableCategoryCount: number;
    visibilityKey: string;
}

export function stalkerContentParams(
    runtime: StalkerContentRuntime
): StalkerContentParams {
    const { store, itvCache } = runtime;
    return {
        contentType: store.selectedContentType(),
        category: store.selectedCategoryId(),
        // ITV fields filter locally; server search would narrow
        // the shared pages behind the independent fullscreen field.
        search:
            store.selectedContentType() === 'itv' ? '' : store.searchPhrase(),
        sortBy: catalogSortBy(runtime),
        genre: activeStalkerGenre(store),
        pageIndex: store.page() + 1,
        currentPlaylist: store.currentPlaylist(),
        // Re-fires the loader once THIS portal's full ITV
        // channel list finishes loading or is refreshed.
        // Read only for ITV and scoped per-portal so a
        // different portal's (or a radio/vod) load never
        // re-fires and re-appends this resource's page.
        itvCacheVersion:
            store.selectedContentType() === 'itv'
                ? itvCache.versionFor(store.currentPlaylist())
                : 0,
        availableCategoryCount: getCategoriesByType(
            store,
            store.selectedContentType(),
            stalkerPlaylistKey(store.currentPlaylist())
        ).filter((category) => String(category.category_id) !== '*').length,
        // Rebuild the list when categories become visible again.
        visibilityKey: runtime.visibilityKey(),
    };
}

/** The content resource loader: one portal page, or the ITV cache. */
export async function loadStalkerContentPage(
    runtime: StalkerContentRuntime,
    params: StalkerContentParams,
    abortSignal: AbortSignal
): Promise<StalkerContentItem[]> {
    const { store } = runtime;
    const playlist = params.currentPlaylist;
    if (!playlist?.portalUrl || nothingToLoad(params, playlist)) {
        patchState(store, buildEmptyContentPatch(params.contentType, null));
        return [];
    }

    const categoryParam = params.category || '*';
    const withheldCategoryIds = withheldStalkerCategoryIds(
        runtime.parentalLock,
        playlist,
        params.contentType
    );
    const retained = applyVisibilityChange(
        runtime,
        params,
        withheldCategoryIds
    );
    if (retained) return retained;

    if (params.contentType === 'itv') {
        const cached = serveItvFromCache(
            runtime,
            playlist,
            categoryParam,
            withheldCategoryIds
        );
        if (cached) return cached;
    }

    const isCurrentRequest = () =>
        isCurrentContentRequest(runtime, params, abortSignal);
    try {
        // Only a fresh list (page 1) blanks the grid
        // for the skeleton; appends keep the already
        // accumulated pages on screen.
        patchState(store, {
            ...(params.pageIndex === 1 ? { paginatedContent: [] } : {}),
            contentError: null,
            appendError: null,
            // A genre chosen in a category the user has left is over.
            ...(store.genreChoice() &&
            store.genreChoice()?.scope !== stalkerGenreScope(store)
                ? { genreChoice: null }
                : {}),
        });

        const response = await requestStalkerContentPage(
            runtime,
            playlist,
            params,
            categoryParam,
            buildContentQuery(params, categoryParam),
            isCurrentRequest
        );

        if (!isCurrentRequest()) {
            return [];
        }

        if (!Array.isArray(response?.js?.data)) {
            const invalidResponseError = new Error(
                'Invalid response structure'
            );
            runtime.logger.warn('Invalid response structure', response);
            return failContentPage(runtime, params, invalidResponseError);
        }

        const rawItems = response.js.data.map((item) =>
            toStalkerContentItem(item, playlist.portalUrl ?? '')
        );
        const rows = publishStalkerContentPage(runtime, {
            params,
            rawItems,
            newItems: withoutWithheldStalkerItems(
                rawItems,
                params.contentType,
                withheldCategoryIds
            ),
            totalItems: response.js.total_items ?? 0,
            isCurrentRequest,
        });
        if (params.pageIndex === 1) {
            void publishGenreTexts(
                runtime,
                playlist,
                params,
                isListedByCopy(runtime, params)
            );
        }
        return rows;
    } catch (error) {
        if (!isCurrentRequest()) {
            return [];
        }

        runtime.logger.warn('Error loading content', {
            contentType: params.contentType,
            category: params.category,
            error,
        });
        return failContentPage(runtime, params, error);
    }
}

/** No genre, an empty catalog's every-item genre, or a hidden genre. */
function nothingToLoad(
    params: StalkerContentParams,
    playlist: PlaylistMeta
): boolean {
    if (!params.category || params.category === '') return true;
    if (
        params.category === '*' &&
        (params.contentType === 'vod' || params.contentType === 'series') &&
        params.availableCategoryCount === 0
    ) {
        return true;
    }
    return (
        params.category !== '*' &&
        !!playlist.hiddenStalkerCategories?.[params.contentType]?.includes(
            params.category
        )
    );
}

/**
 * Removes newly withheld rows before waiting for the portal and rebuilds
 * accumulated pages under the new visibility settings. Answers the kept
 * rows when the list restarts from its first page instead.
 */
function applyVisibilityChange(
    runtime: StalkerContentRuntime,
    params: StalkerContentParams,
    withheldCategoryIds: ReadonlySet<string>
): StalkerContentItem[] | null {
    const { store } = runtime;
    if (
        runtime.lastVisibilityKey !== null &&
        params.visibilityKey !== runtime.lastVisibilityKey
    ) {
        runtime.lastVisibilityKey = params.visibilityKey;
        const retained = withoutWithheldStalkerItems(
            store.paginatedContent(),
            params.contentType,
            withheldCategoryIds
        );
        patchState(store, {
            paginatedContent: retained,
            ...(params.contentType === 'itv'
                ? {
                      itvChannels: withoutWithheldStalkerItems(
                          store.itvChannels(),
                          'itv',
                          withheldCategoryIds
                      ),
                  }
                : params.contentType === 'radio'
                  ? {
                        radioChannels: withoutWithheldStalkerItems(
                            store.radioChannels(),
                            'radio',
                            withheldCategoryIds
                        ),
                    }
                  : {}),
        });
        if (params.pageIndex > 1) {
            store.setPage?.(0);
            return retained;
        }
    }
    runtime.lastVisibilityKey = params.visibilityKey;
    return null;
}

function serveItvFromCache(
    runtime: StalkerContentRuntime,
    playlist: PlaylistMeta,
    categoryParam: string,
    withheldCategoryIds: ReadonlySet<string>
): StalkerContentItem[] | null {
    const cachedChannels = runtime.itvCache.getChannels(playlist);
    const channels =
        cachedChannels !== null
            ? withoutWithheldStalkerItems(
                  filterItvChannelsByGenre(cachedChannels, categoryParam),
                  'itv',
                  withheldCategoryIds
              )
            : null;
    // Serve from the cache only when it actually
    // has channels for this genre. Censored (adult)
    // genres are typically EXCLUDED from
    // get_all_channels by the portal, so an empty
    // filter result falls through to the legacy
    // paged fetch, which still returns them.
    if (channels !== null && (categoryParam === '*' || channels.length > 0)) {
        patchState(runtime.store, {
            totalCount: channels.length,
            paginatedContent: channels,
            itvChannels: channels,
            itvChannelsSource: {
                playlistKey: stalkerPlaylistKey(playlist),
                category: String(categoryParam),
            },
            hasMoreChannels: false,
            contentError: null,
        });
        return channels;
    }

    // Full-list load runs in the background; the
    // resource re-fires via `itvCacheVersion` once
    // the cache is ready. Until then the legacy
    // paged flow below serves the first pages.
    void runtime.itvCache.ensureLoaded(playlist);
    return null;
}

function isCurrentContentRequest(
    runtime: StalkerContentRuntime,
    params: StalkerContentParams,
    abortSignal: AbortSignal
): boolean {
    const { store, itvCache } = runtime;
    const currentPlaylist = store.currentPlaylist();

    return (
        !abortSignal.aborted &&
        params.contentType === store.selectedContentType() &&
        params.category === store.selectedCategoryId() &&
        (params.contentType === 'itv' ||
            params.search === store.searchPhrase()) &&
        params.sortBy === catalogSortBy(runtime) &&
        (params.genre ?? null) === activeStalkerGenre(store) &&
        params.pageIndex === store.page() + 1 &&
        stalkerPlaylistKey(params.currentPlaylist) ===
            stalkerPlaylistKey(currentPlaylist) &&
        params.visibilityKey === runtime.visibilityKey() &&
        // A legacy paged response must not overwrite
        // the full cached list that a re-fired
        // loader served in the meantime. Scoped
        // per-portal and to ITV so another portal's
        // load never invalidates this response.
        params.itvCacheVersion ===
            (params.contentType === 'itv'
                ? itvCache.versionFor(currentPlaylist)
                : 0)
    );
}

function buildContentQuery(
    params: StalkerContentParams,
    categoryParam: string
): Record<string, string | number> {
    const queryParams: Record<string, string | number> = {
        action: StalkerContentTypes[params.contentType].getContentAction,
        type: params.contentType,
        sortby: 'added',
        ...(params.search !== '' ? { search: params.search } : {}),
        p: params.pageIndex,
    };

    if (params.contentType === 'vod' || params.contentType === 'series') {
        if (params.contentType === 'vod') {
            queryParams['genre'] = '0';
        }
        queryParams['category'] = categoryParam;
        // Provider order: the portal's own order.
        if (params.sortBy) {
            queryParams['sortby'] = params.sortBy;
        } else {
            delete queryParams['sortby'];
        }
    } else if (params.contentType === 'itv') {
        queryParams['category'] = categoryParam;
        queryParams['genre'] = categoryParam;
    } else {
        queryParams['category'] = categoryParam;
        queryParams['sortby'] = 'number';
    }
    return queryParams;
}

/** A failed append keeps the pages on screen; a failed first page clears. */
function failContentPage(
    runtime: StalkerContentRuntime,
    params: StalkerContentParams,
    error: unknown
): StalkerContentItem[] {
    if (params.pageIndex > 1) {
        // Keep the accumulated pages; the grid
        // tail offers a retry for this page.
        patchState(runtime.store, { appendError: error });
        return runtime.store.paginatedContent();
    }
    patchState(
        runtime.store,
        buildEmptyContentPatch(params.contentType, error)
    );
    return [];
}
