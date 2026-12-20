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

type SearchSource = 'local' | 'portal';

/**
 * Which side answered page 1 of the search a caller is paging through. The
 * later pages stay with it: the two sides order and size their pages
 * differently, so a copy that finishes (or goes away) between two pages
 * would otherwise skip or repeat titles.
 */
const pagedSources = new WeakMap<
    StalkerSearchDeps,
    { key: string; source: SearchSource }
>();

/**
 * One page of search results for a Stalker source. A finished local copy of
 * the catalog answers without a portal request and over every title, not
 * only what the portal's own search matches; without one, or with the
 * experiment switched off, the portal is asked as before. Page 1 decides
 * for the whole search; a later page of a search the copy started fails
 * when the copy can no longer answer, so the caller retries or starts over.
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
    const key = JSON.stringify([playlist?._id, type, term]);
    const known = pagedSources.get(deps);
    const pinned = page > 1 && known?.key === key ? known.source : null;
    // Not `async`: with the experiment off this is the portal request
    // itself, with no extra turn before or after it.
    if (pinned === 'portal' || deps.localCatalog?.() !== true) {
        if (page <= 1) {
            pagedSources.set(deps, { key, source: 'portal' });
        }
        return askPortal();
    }
    return searchLocalCopy(playlist, type, term, page).then((local) => {
        if (local) {
            if (page <= 1) {
                pagedSources.set(deps, { key, source: 'local' });
            }
            return local;
        }
        if (pinned === 'local') {
            throw new Error('The local catalog copy stopped answering.');
        }
        if (page <= 1) {
            pagedSources.set(deps, { key, source: 'portal' });
        }
        return askPortal();
    });
}
