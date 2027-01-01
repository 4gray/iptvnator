const LEGACY_PAGES = 20;
const LEGACY_PAGE_SIZE = 60;
const SMALL_TV_PAGE_SIZE = 40;

/**
 * Preserve the previous 1,200-title reach at the TV's 40-title page boundary.
 * Rollback uses the original 60-title pages. A provider with smaller native
 * pages never had that reach; retain its 20-request bound rather than fanning
 * out an arbitrary number of small requests.
 * Select the limit from the first response for the whole lookup.
 */
export function catalogLookupPageLimit(pageSize?: number): number {
    return pageSize === SMALL_TV_PAGE_SIZE
        ? Math.ceil((LEGACY_PAGES * LEGACY_PAGE_SIZE) / SMALL_TV_PAGE_SIZE)
        : LEGACY_PAGES;
}
