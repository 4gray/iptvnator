import type { PlaylistMeta } from '@iptvnator/shared/interfaces';
import type { StalkerVodSource } from '../../models';
import { executeStalkerRequest } from '../utils';
import type { StalkerContentParams } from './with-stalker-content.page';
import type { StalkerContentRuntime } from './with-stalker-content.runtime';
import {
    type StalkerOrderedListResponse,
    stalkerPlaylistKey,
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
    categoryId: string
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
                sortBy: params.sortBy as 'added' | 'name',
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
