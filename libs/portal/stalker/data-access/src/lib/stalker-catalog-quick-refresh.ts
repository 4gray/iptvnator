import type { StalkerCatalogTypeState } from '@iptvnator/shared/interfaces';
import type { StalkerCatalogCrawlOptions } from './stalker-catalog-crawl';

/**
 * Kill switch: localStorage value `off` restores the fixed pause between
 * pages and the full pass on every refresh. Added in December 2026 (0.27);
 * remove it by 0.29.
 */
export const STALKER_CATALOG_FAST_SYNC_KILL_SWITCH_KEY =
    'iptvnator.stalkerCatalogFastSync';

const KNOWN_PAGES_TO_END = 2;
/** A copy this old is read in full again, whatever the counts say. */
const FULL_PASS_EVERY_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * How one content type is read: the pace, and whether its refresh may end
 * where the copy begins.
 *
 * The catalog is read newest first, so a refresh meets the titles added since
 * the last pass and then the ones the copy already holds. Two pages in a row
 * of known titles mark that point. Ending there is only right when nothing
 * was removed meanwhile, which the portal's own count tells: it has to have
 * grown by exactly the new titles since the pass before. Any other count
 * (a removed title, a portal that does not order by date or does not count)
 * lets the pass run to its end as before, where unseen titles are dropped.
 *
 * The count is compared with the one the last pass saw, not with the size of
 * the copy: portals count titles the list never delivers (the same id twice,
 * a hidden title), so a complete copy can stay a few titles short of
 * `total_items` for good. Only a copy far short of its count is not trusted.
 *
 * A title the portal renamed or moved without touching its date is beyond
 * such a refresh, so a week after the last full pass the next one is full.
 */
export interface StalkerCatalogFastSync {
    readonly pacing: Pick<StalkerCatalogCrawlOptions<never>, 'minDelayMs'>;
    /** True once `afterPage` has ended the pass early. */
    readonly caughtUp: boolean;
    /** `'stop'` once the pass has met everything that is new. */
    afterPage(
        rows: number,
        known: number,
        progress: { total: number | null }
    ): 'stop' | undefined;
}

function safeLocalStorage(): Pick<Storage, 'getItem'> | undefined {
    try {
        return typeof localStorage === 'undefined' ? undefined : localStorage;
    } catch {
        return undefined;
    }
}

/** Only the refresh of a finished copy, from its first page, may end early. */
function mayEndEarly(state: StalkerCatalogTypeState, now: number): boolean {
    const lastFullPass = Date.parse(state.completedAt ?? '');
    return (
        Number.isFinite(lastFullPass) &&
        now - lastFullPass < FULL_PASS_EVERY_MS &&
        state.nextPage === 1 &&
        state.loaded === 0 &&
        state.stored > 0
    );
}

/** A complete copy may miss this share of the portal's count, or 10 titles. */
const MAX_UNDELIVERED_SHARE = 0.01;

/** The count the portal reports when only `added` titles are new. */
function expectedTotal(state: StalkerCatalogTypeState, added: number): number {
    const undelivered = (state.total ?? state.stored) - state.stored;
    const isTrusted =
        undelivered >= 0 &&
        undelivered <= Math.max(10, (state.total ?? 0) * MAX_UNDELIVERED_SHARE);
    return state.stored + added + (isTrusted ? undelivered : 0);
}

export function createStalkerCatalogFastSync(
    state: StalkerCatalogTypeState,
    now = Date.now(),
    storage: Pick<Storage, 'getItem'> | undefined = safeLocalStorage()
): StalkerCatalogFastSync {
    const isOff =
        storage?.getItem(STALKER_CATALOG_FAST_SYNC_KILL_SWITCH_KEY) === 'off';
    let isOpen = !isOff && mayEndEarly(state, now);
    let added = 0;
    let knownPages = 0;
    let caughtUp = false;
    return {
        // A floor above every ceiling is the fixed pause of the old crawl.
        pacing: isOff ? { minDelayMs: Number.POSITIVE_INFINITY } : {},
        get caughtUp() {
            return caughtUp;
        },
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
            caughtUp = total !== null && total === expectedTotal(state, added);
            return caughtUp ? 'stop' : undefined;
        },
    };
}
