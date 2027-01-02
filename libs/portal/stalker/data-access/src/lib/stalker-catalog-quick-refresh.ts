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
 * of known titles mark that point. Ending there is only right when no new
 * title lies further down, which the portal's own count tells: it must not
 * promise more titles than the copy and the new ones make. A count that does
 * (a portal that does not order by date) or no count at all lets the pass
 * run to its end as before, where unseen titles are dropped.
 *
 * A count that is lower means the portal has removed titles. Portals replace
 * titles every day, so a refresh that read everything for each removal would
 * never be quick: it ends early all the same and the removed titles stay in
 * the copy until the next full pass. That is a week after the last one at
 * the latest, and at once when more than `MAX_DRIFT_SHARE` of the copy is
 * waiting to be removed.
 *
 * The count is compared with the one the last pass saw, not with the size of
 * the copy alone: portals count titles the list never delivers (the same id
 * twice, a hidden title), so a complete copy can stay a few titles short of
 * `total_items` for good.
 *
 * A title the portal renamed or moved without touching its date is beyond
 * such a refresh too; the weekly full pass picks it up.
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

/** Share of the portal's count (or 10 titles) a copy may be off by. */
const MAX_DRIFT_SHARE = 0.01;

const allowance = (total: number | null): number =>
    Math.max(10, (total ?? 0) * MAX_DRIFT_SHARE);

/** The count the portal reports when only `added` titles are new. */
function expectedTotal(state: StalkerCatalogTypeState, added: number): number {
    const undelivered = (state.total ?? state.stored) - state.stored;
    const isTrusted = undelivered >= 0 && undelivered <= allowance(state.total);
    return state.stored + added + (isTrusted ? undelivered : 0);
}

/** True when the count leaves no new title unmet and few removed ones. */
function fits(expected: number, total: number | null): boolean {
    return (
        total !== null &&
        total <= expected &&
        expected - total <= allowance(total)
    );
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
            caughtUp = fits(expectedTotal(state, added), total);
            return caughtUp ? 'stop' : undefined;
        },
    };
}
