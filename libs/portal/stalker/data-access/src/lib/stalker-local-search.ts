import type { PlaylistMeta } from '@iptvnator/shared/interfaces';
import type { StalkerVodSource } from './models';
import type { StalkerRequestOptions } from './stalker-request-options';
import {
    loadStalkerSearchPage,
    type StalkerSearchContentType,
    type StalkerSearchPage,
} from './stalker-search-page';
import { processItemUrls } from './stores/utils/stalker-content-mappers';
import type { StalkerRequestDeps } from './stores/utils/stalker-request.utils';

export interface StalkerSearchDeps extends StalkerRequestDeps {
    /** Whether the experimental local catalog copy may answer. */
    localCatalog?: () => boolean | undefined;
}

/** Titles per page when the local copy answers. */
export const STALKER_LOCAL_SEARCH_PAGE_SIZE = 100;

async function searchLocalCopy(
    playlist: PlaylistMeta,
    type: StalkerSearchContentType,
    term: string,
    page: number
): Promise<StalkerSearchPage | null> {
    const search =
        typeof window !== 'undefined'
            ? window.electron?.dbSearchStalkerCatalog
            : undefined;
    if (typeof search !== 'function' || !playlist?._id) {
        return null;
    }
    try {
        const result = await search(playlist._id, {
            type,
            term,
            page,
            pageSize: STALKER_LOCAL_SEARCH_PAGE_SIZE,
        });
        if (!result || !Array.isArray(result.items)) {
            return null;
        }
        return {
            rawItems: result.items
                .filter(
                    (item): item is StalkerVodSource =>
                        !!item && typeof item === 'object'
                )
                .map((item) => processItemUrls(item, playlist.portalUrl ?? '')),
            totalItems: result.total,
        };
    } catch {
        // A broken copy must never cost the user the portal's own search.
        return null;
    }
}

/**
 * One page of search results for a Stalker source. A finished local copy of
 * the catalog answers without a portal request and over every title, not
 * only what the portal's own search matches; without one, or with the
 * experiment switched off, the portal is asked as before.
 */
export function searchStalkerCatalogPage(
    deps: StalkerSearchDeps,
    playlist: PlaylistMeta,
    type: StalkerSearchContentType,
    term: string,
    page: number,
    options?: StalkerRequestOptions
): Promise<StalkerSearchPage> {
    const askPortal = () =>
        loadStalkerSearchPage(deps, playlist, type, term, page, options);
    // Not `async`: with the experiment off this is the portal request
    // itself, with no extra turn before or after it.
    return deps.localCatalog?.() === true
        ? searchLocalCopy(playlist, type, term, page).then(
              (local) => local ?? askPortal()
          )
        : askPortal();
}
