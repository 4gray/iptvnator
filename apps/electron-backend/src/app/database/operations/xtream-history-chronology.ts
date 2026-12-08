import type { XtreamHistoryRecovery } from '@iptvnator/shared/interfaces';

export type RecoveredHistoryRow =
    XtreamHistoryRecovery['recentlyViewed'][number];

export const historyIdentity = (
    row: Pick<RecoveredHistoryRow, 'contentType' | 'xtreamId'>
) => `${row.contentType}:${row.xtreamId}`;

function historyTime(value: string): number {
    // SQLite's default clock stores UTC with a space and without a zone suffix.
    const sqliteTimestamp = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(\.\d+)?$/;
    const time = Date.parse(
        sqliteTimestamp.test(value) ? value.replace(' ', 'T') + 'Z' : value
    );
    return Number.isFinite(time) ? time : Number.NEGATIVE_INFINITY;
}

export const isLaterWatch = (first: string, second: string): boolean =>
    historyTime(first) > historyTime(second);

export function indexLatestHistory(
    rows: readonly RecoveredHistoryRow[]
): Map<string, RecoveredHistoryRow> {
    const latest = new Map<string, RecoveredHistoryRow>();
    for (const row of rows) {
        const key = historyIdentity(row);
        const current = latest.get(key);
        if (!current || !isLaterWatch(current.viewedAt, row.viewedAt))
            latest.set(key, row);
    }
    return latest;
}
