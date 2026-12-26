import type {
    StalkerCatalogCheckRecord,
    StalkerCatalogCheckResult,
} from '@iptvnator/portal/stalker/data-access';
import type { StalkerCatalogTypeState } from '@iptvnator/shared/interfaces';
import type {
    CatalogSyncResult,
    CatalogSyncSchedule,
    CatalogSyncView,
} from '@iptvnator/ui/components';
import type { StalkerCatalogSyncInput } from './workspace-shell-stalker-catalog-sync';

/** Days between checks, with the label of each choice. */
const INTERVALS: readonly [number, string][] = [
    [0, 'WORKSPACE.SHELL.CATALOG_SYNC_CHECK_MANUAL'],
    [1, 'WORKSPACE.SHELL.CATALOG_SYNC_CHECK_DAILY'],
    [3, 'WORKSPACE.SHELL.CATALOG_SYNC_CHECK_3_DAYS'],
    [7, 'WORKSPACE.SHELL.CATALOG_SYNC_CHECK_WEEKLY'],
];
const TROUBLE: readonly [StalkerCatalogTypeState['status'], string][] = [
    ['refused', 'WORKSPACE.SHELL.CATALOG_SYNC_LOCAL_REFUSED'],
    ['failed', 'WORKSPACE.SHELL.CATALOG_SYNC_LOCAL_FAILED'],
];

export interface StalkerCatalogCheckInput extends StalkerCatalogSyncInput {
    record: StalkerCatalogCheckRecord;
    /** The pass that is running is a check of a finished copy. */
    isChecking: boolean;
}

const sumAdded = (result: StalkerCatalogCheckResult): number =>
    Object.values(result.added).reduce((sum, count) => sum + (count ?? 0), 0);

/** A copy that has been read in full once stays usable whatever came after. */
function hasFinishedStalkerCopy(
    types: readonly StalkerCatalogTypeState[]
): boolean {
    return types.length > 0 && types.every((state) => !!state.completedAt);
}

/**
 * The result that still describes the copy. A failure that a later pass
 * has repaired, or a success that a later failure followed, says nothing
 * about the copy as it is now.
 */
export function currentStalkerCheckResult(
    record: StalkerCatalogCheckRecord,
    types: readonly StalkerCatalogTypeState[]
): StalkerCatalogCheckResult | null {
    const last = record.last;
    const isComplete = types.every((state) => state.status === 'complete');
    return last && (last.outcome === 'complete') === isComplete ? last : null;
}

function scheduleOf(input: StalkerCatalogCheckInput): CatalogSyncSchedule {
    const { translate, record } = input;
    return {
        label: translate('WORKSPACE.SHELL.CATALOG_SYNC_CHECK_LABEL'),
        hint: translate(
            record.intervalDays > 0
                ? 'WORKSPACE.SHELL.CATALOG_SYNC_CHECK_HINT_AUTO'
                : 'WORKSPACE.SHELL.CATALOG_SYNC_CHECK_HINT_MANUAL'
        ),
        value: String(record.intervalDays),
        options: INTERVALS.map(([days, key]) => ({
            value: String(days),
            label: translate(key),
        })),
    };
}

function troubleResult(
    input: StalkerCatalogCheckInput
): CatalogSyncResult | null {
    const trouble = TROUBLE.find(([status]) =>
        input.types.some((state) => state.status === status)
    );
    return trouble
        ? {
              tone: 'trouble',
              text: input.translate(trouble[1]),
              detail: input.translate('WORKSPACE.SHELL.CATALOG_SYNC_COPY_KEPT'),
          }
        : null;
}

/**
 * Turns the panel of a source with a finished local copy into the report of
 * its checks: how often it is checked, what the last check found, and that
 * a check which failed has left the copy as it was.
 */
export function withStalkerCatalogCheck(
    view: CatalogSyncView,
    input: StalkerCatalogCheckInput
): CatalogSyncView {
    const { translate, types } = input;
    if (!hasFinishedStalkerCopy(types)) {
        return view;
    }
    const schedule = scheduleOf(input);
    if ((view.state ?? 'syncing') === 'syncing') {
        // A check reads a few pages: page counts would promise a long wait.
        return input.isChecking
            ? {
                  ...view,
                  title: input.sourceTitle,
                  status: translate('WORKSPACE.SHELL.CATALOG_SYNC_CHECKING'),
                  percent: null,
                  rows: [],
                  schedule,
              }
            : view;
    }
    const last = currentStalkerCheckResult(input.record, types);
    const trouble = troubleResult(input);
    if (trouble) {
        return {
            ...view,
            status: last
                ? translate('WORKSPACE.SHELL.CATALOG_SYNC_CHECK_FAILED_AT', {
                      time: input.formatTime(last.at),
                  })
                : '',
            result: trouble,
            // What the copy holds, not how far the failed pass came.
            rows: view.rows.map((row) => {
                const state = types.find((type) => type.type === row.id);
                return state
                    ? { ...row, detail: input.formatNumber(state.stored) }
                    : row;
            }),
            actionLabel: translate('WORKSPACE.SHELL.CATALOG_SYNC_CHECK_NOW'),
            attention: !!last && last.scheduled && !last.seen,
            schedule,
        };
    }
    if (types.some((state) => state.status !== 'complete')) {
        // Stopped by hand: the panel already says how to continue.
        return { ...view, schedule };
    }
    // A closed report leaves the panel, its "+N" on the rows included.
    const shown = last && !last.dismissed ? last : null;
    const added = shown ? sumAdded(shown) : 0;
    const dismissLabel = translate('CLOSE');
    return {
        ...view,
        state: shown && !shown.seen && added > 0 ? 'done' : 'idle',
        result: !shown
            ? undefined
            : added > 0
              ? {
                    tone: 'new',
                    text: translate('WORKSPACE.SHELL.CATALOG_SYNC_NEW_TITLES', {
                        count: input.formatNumber(added),
                    }),
                    actionLabel: translate(
                        'WORKSPACE.SHELL.CATALOG_SYNC_SHOW_NEW'
                    ),
                    dismissLabel,
                }
              : {
                    tone: 'none',
                    text: translate('WORKSPACE.SHELL.CATALOG_SYNC_NOTHING_NEW'),
                    dismissLabel,
                },
        rows: view.rows.map((row) => {
            const count = shown?.added[row.id as 'vod' | 'series'] ?? 0;
            return count > 0
                ? { ...row, delta: `+${input.formatNumber(count)}` }
                : row;
        }),
        actionLabel: translate('WORKSPACE.SHELL.CATALOG_SYNC_CHECK_NOW'),
        schedule,
    };
}

/** The section that holds what the last check added. */
export function newTitlesSection(
    record: StalkerCatalogCheckRecord
): 'vod' | 'series' {
    return !record.last?.added.vod && record.last?.added.series
        ? 'series'
        : 'vod';
}

/**
 * The section whose "New" row lists more titles (movies on a tie), or
 * `null` when neither lists any; `withheld` gives a section's left-out
 * category ids, as its page leaves them out.
 */
export function newTitlesListSection(
    types: readonly StalkerCatalogTypeState[] | null | undefined,
    withheld: (type: 'vod' | 'series') => ReadonlySet<string>
): 'vod' | 'series' | null {
    const total = (type: 'vod' | 'series') => {
        const left = withheld(type);
        return Object.entries(
            types?.find((state) => state.type === type)?.newCounts ?? {}
        ).reduce((sum, [id, count]) => (left.has(id) ? sum : sum + count), 0);
    };
    const movies = total('vod');
    const series = total('series');
    if (movies === 0 && series === 0) return null;
    return series > movies ? 'series' : 'vod';
}
