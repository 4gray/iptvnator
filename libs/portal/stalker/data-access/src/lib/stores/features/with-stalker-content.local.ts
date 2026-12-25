import { patchState } from '@ngrx/signals';
import type { CatalogGenreKey } from '@iptvnator/portal/shared/util';
import {
    ALL_CATEGORIES_WITHHELD,
    STALKER_CATALOG_NEW_CATEGORY_ID,
    type PlaylistMeta,
    type StalkerCatalogListing,
} from '@iptvnator/shared/interfaces';
import type { StalkerVodSource } from '../../models';
import { executeStalkerRequest } from '../utils';
import { chosenGenreTexts } from './with-stalker-content.genres';
import type { StalkerContentParams } from './with-stalker-content.page';
import type { StalkerContentRuntime } from './with-stalker-content.runtime';
import {
    type StalkerOrderedListResponse,
    stalkerPlaylistKey,
    withheldStalkerCategoryIds,
} from './with-stalker-content.state';

/** Titles per page when the local copy answers a category page. */
export const STALKER_LOCAL_CATALOG_PAGE_SIZE = 100;

/** Lists a store pages through at once (Similar keeps one to return to). */
const MAX_PAGED_LISTS = 16;

type StalkerCatalogPageSource = 'local' | 'portal';

/**
 * The copy and the portal size and order their pages differently, so the
 * side that answered page 1 of a list answers its later pages too.
 */
function listKey(params: StalkerContentParams): string {
    return JSON.stringify([
        stalkerPlaylistKey(params.currentPlaylist),
        params.contentType,
        params.category,
        params.search,
        params.sortBy,
        params.genre ?? null,
    ]);
}

function remember(
    runtime: StalkerContentRuntime,
    key: string,
    source: StalkerCatalogPageSource
): void {
    const known = runtime.catalogPageSources;
    known.delete(key);
    known.set(key, source);
    if (known.size > MAX_PAGED_LISTS) {
        known.delete(known.keys().next().value as string);
    }
}

/**
 * The local copy can answer movie and series pages in an order it stores:
 * by date added or by title. The portal's own order is known to the portal
 * alone.
 */
function mayAskCopy(
    runtime: StalkerContentRuntime,
    params: StalkerContentParams
): boolean {
    return (
        runtime.localCatalog() === true &&
        (params.contentType === 'vod' || params.contentType === 'series') &&
        (params.sortBy === 'added' || params.sortBy === 'name') &&
        !!params.currentPlaylist?._id
    );
}

async function readCopy(
    playlist: PlaylistMeta,
    params: StalkerContentParams,
    categoryId: string,
    narrowed: Pick<
        StalkerCatalogListing,
        'excludeCategoryIds' | 'genreTexts'
    > = {}
): Promise<StalkerOrderedListResponse | null> {
    const search =
        typeof window !== 'undefined'
            ? window.electron?.dbSearchStalkerCatalog
            : undefined;
    if (typeof search !== 'function') {
        return null;
    }
    try {
        const result = await search(playlist._id, {
            type: params.contentType as 'vod' | 'series',
            term: params.search,
            page: params.pageIndex,
            pageSize: STALKER_LOCAL_CATALOG_PAGE_SIZE,
            listing: {
                categoryId,
                sortBy: params.sortBy === 'name' ? 'name' : 'added',
                ...narrowed,
            },
        });
        if (!result || !Array.isArray(result.items)) {
            return null;
        }
        return {
            js: {
                data: result.items.filter(
                    (item): item is StalkerVodSource =>
                        !!item && typeof item === 'object'
                ),
                total_items: result.total,
            },
        };
    } catch {
        // A broken copy must never cost the user the portal's own list.
        return null;
    }
}

/**
 * One page of a category: from a finished local copy when the experiment
 * is on, otherwise from the portal as before. A later page of a list the
 * copy started restarts the list (if it is still the one on screen) when
 * the copy stops answering, because the portal's page of the same number
 * holds other titles.
 */
export async function requestStalkerContentPage(
    runtime: StalkerContentRuntime,
    playlist: PlaylistMeta,
    params: StalkerContentParams,
    categoryId: string,
    query: Record<string, string | number>,
    isCurrentRequest: () => boolean
): Promise<StalkerOrderedListResponse> {
    const askPortal = () =>
        executeStalkerRequest<StalkerOrderedListResponse>(
            runtime.requestDeps,
            playlist,
            query
        );
    if (params.genre) {
        return requestGenrePage(
            runtime,
            playlist,
            { ...params, genre: params.genre },
            categoryId,
            isCurrentRequest
        );
    }
    if (categoryId === STALKER_CATALOG_NEW_CATEGORY_ID) {
        return requestNewTitlesPage(runtime, playlist, params);
    }
    const key = listKey(params);
    const firstPage = params.pageIndex <= 1;
    const pinned = firstPage ? null : runtime.catalogPageSources.get(key);
    if (pinned === 'portal' || !mayAskCopy(runtime, params)) {
        if (firstPage) remember(runtime, key, 'portal');
        return askPortal();
    }
    const local = await readCopy(playlist, params, categoryId);
    if (local) {
        if (firstPage) remember(runtime, key, 'local');
        return local;
    }
    if (pinned === 'local') {
        runtime.catalogPageSources.delete(key);
        // Only the list on screen restarts: a late answer for a list the
        // user has left must not reset the page of the one they are in.
        if (isCurrentRequest()) {
            runtime.store.setPage?.(0);
        }
        throw new Error('The local catalog copy stopped answering.');
    }
    if (firstPage) remember(runtime, key, 'portal');
    return askPortal();
}

/** Whether the copy answered the first page of this list. */
export function isListedByCopy(
    runtime: StalkerContentRuntime,
    params: StalkerContentParams
): boolean {
    return (
        !!params.genre ||
        params.category === STALKER_CATALOG_NEW_CATEGORY_ID ||
        runtime.catalogPageSources.get(listKey(params)) === 'local'
    );
}

/**
 * Portals cannot narrow a list by genre, so only the copy answers here. When
 * it stops answering the choice is dropped and the whole list comes back.
 */
async function requestGenrePage(
    runtime: StalkerContentRuntime,
    playlist: PlaylistMeta,
    params: StalkerContentParams & { genre: CatalogGenreKey },
    categoryId: string,
    isCurrentRequest: () => boolean
): Promise<StalkerOrderedListResponse> {
    const narrowed =
        runtime.localCatalog() === true
            ? await chosenGenreTexts(
                  runtime,
                  playlist,
                  params,
                  isCurrentRequest
              )
            : null;
    const local =
        narrowed && (await readCopy(playlist, params, categoryId, narrowed));
    if (local) return local;
    if (isCurrentRequest()) {
        patchState(runtime.store, { genreChoice: null, genreTexts: null });
        runtime.store.setPage?.(0);
    }
    throw new Error('A genre needs a finished local catalog copy.');
}

/**
 * The new titles are known to the local copy alone: without its answer the
 * page fails instead of asking the portal for a category it does not have.
 * Hidden and locked categories stay out of the count as well as the rows.
 */
async function requestNewTitlesPage(
    runtime: StalkerContentRuntime,
    playlist: PlaylistMeta,
    params: StalkerContentParams
): Promise<StalkerOrderedListResponse> {
    const withheld = withheldStalkerCategoryIds(
        runtime.parentalLock,
        playlist,
        params.contentType
    );
    // A lock that cannot be read withholds every category, unlisted ones too.
    if (withheld === ALL_CATEGORIES_WITHHELD) {
        return { js: { data: [], total_items: 0 } };
    }
    const local =
        runtime.localCatalog() === true &&
        (params.contentType === 'vod' || params.contentType === 'series') &&
        !!playlist._id
            ? await readCopy(
                  playlist,
                  params,
                  STALKER_CATALOG_NEW_CATEGORY_ID,
                  { excludeCategoryIds: [...withheld] }
              )
            : null;
    if (!local) {
        throw new Error('The new titles need a finished local catalog copy.');
    }
    return local;
}
