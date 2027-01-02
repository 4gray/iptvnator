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
 * of known titles mark that point, and the pass ends there when the portal's
 * own count is close to the copy plus the new titles.
 *
 * The count cannot be held to the title. Portals replace titles every day,
 * so it often goes down while new titles arrive, and some count a title a
 * day or two before their list delivers it, so it can be higher too. A pass
 * that read everything for each such difference would never be quick.
 *
 * - A lower count means removed titles. They stay in the copy until the next
 *   full pass: a week after the last one at the latest, and at once when
 *   more than `MAX_DRIFT_SHARE` of the count is waiting to be removed.
 * - A higher count is only accepted from a portal that has delivered every
 *   page of this pass newest first, with dates that fall along the way. One that does not order by date may hold
 *   a new title anywhere, and is read to its end as before.
 * - No count at all is read to its end too.
 *
 * A title the portal renamed or moved without touching its date is beyond
 * such a refresh; the weekly full pass picks it up.
 */
export interface StalkerCatalogFastSync {
    readonly pacing: Pick<StalkerCatalogCrawlOptions<never>, 'minDelayMs'>;
    /** True once `afterPage` has ended the pass early. */
    readonly caughtUp: boolean;
    /** `'stop'` once the pass has met everything that is new. */
    afterPage(
        rows: readonly { added?: unknown }[],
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

/**
 * True when the count is close enough to the copy to end the pass.
 *
 * A portal that does not list newest first may hold a new title anywhere, so
 * its count must not have grown by more than the new titles the pass met:
 * neither over the copy nor over the count of the last pass, which removed
 * titles still in the copy would otherwise hide.
 */
function fits(
    state: StalkerCatalogTypeState,
    added: number,
    total: number | null,
    isNewestFirst: boolean
): boolean {
    if (total === null) {
        return false;
    }
    const expected = state.stored + added;
    const hasUnmetTitles =
        total > expected || total > (state.total ?? total) + added;
    return (
        Math.abs(total - expected) <= Math.max(10, total * MAX_DRIFT_SHARE) &&
        (isNewestFirst || !hasUnmetTitles)
    );
}

/** The date of the last row, or `null` once a row is out of order or undated. */
function lastDateInOrder(
    rows: readonly { added?: unknown }[],
    before: string | null
): string | null {
    let last = before;
    for (const { added } of rows) {
        if (typeof added !== 'string' || added === '') {
            return null;
        }
        if (last !== null && added > last) {
            return null;
        }
        last = added;
    }
    return last;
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
    let isNewestFirst = true;
    let firstDate: string | null = null;
    let lastDate: string | null = null;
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
            lastDate = isNewestFirst ? lastDateInOrder(rows, lastDate) : null;
            isNewestFirst = lastDate !== null;
            firstDate ??=
                typeof rows[0]?.added === 'string' ? rows[0].added : null;
            added += rows.length - known;
            knownPages =
                rows.length > 0 && known === rows.length ? knownPages + 1 : 0;
            if (knownPages < KNOWN_PAGES_TO_END) {
                return undefined;
            }
            // Decided once: a count that does not fit means a full pass.
            isOpen = false;
            // One date on every row orders nothing: the dates have to fall.
            const isDated = isNewestFirst && lastDate !== firstDate;
            caughtUp = fits(state, added, total, isDated);
            return caughtUp ? 'stop' : undefined;
        },
    };
}
