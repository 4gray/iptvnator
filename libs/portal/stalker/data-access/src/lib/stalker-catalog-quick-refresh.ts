import type { StalkerCatalogTypeState } from '@iptvnator/shared/interfaces';

/**
 * Lets the refresh of a finished copy end where the copy begins.
 *
 * The catalog is read newest first, so a refresh meets the titles added since
 * the last pass and then the ones the copy already holds. Two pages in a row
 * of known titles mark that point. Ending there is only right when nothing
 * was removed meanwhile, which the portal's own count tells: the copy plus
 * the new titles has to be exactly as large as the catalog. Any other count
 * (a removed title, a portal that does not order by date or does not count)
 * lets the pass run to its end as before, where unseen titles are dropped.
 */
const KNOWN_PAGES_TO_END = 2;

export interface StalkerCatalogQuickRefresh {
    /** `'stop'` once the pass has met everything that is new. */
    afterPage(
        rows: number,
        known: number,
        progress: { total: number | null }
    ): 'stop' | undefined;
}

/** `null` for a first copy, and for a refresh that is being continued. */
export function createStalkerCatalogQuickRefresh(
    state: StalkerCatalogTypeState
): StalkerCatalogQuickRefresh | null {
    const isFreshRefresh =
        state.completedAt !== null &&
        state.nextPage === 1 &&
        state.loaded === 0 &&
        state.stored > 0;
    if (!isFreshRefresh) {
        return null;
    }
    let added = 0;
    let knownPages = 0;
    let isOpen = true;
    return {
        afterPage(rows, known, { total }) {
            if (!isOpen) {
                return undefined;
            }
            added += rows - known;
            knownPages = rows > 0 && known === rows ? knownPages + 1 : 0;
            if (knownPages < KNOWN_PAGES_TO_END) {
                return undefined;
            }
            // Decided once: a count that does not fit means a full pass.
            isOpen = false;
            return total !== null && state.stored + added === total
                ? 'stop'
                : undefined;
        },
    };
}
