import type BetterSqlite3 from 'better-sqlite3';
import { epgSqlTimestamp } from '@iptvnator/shared/database/epg-time';

export interface EpgOldestProgramStartsRequest {
    sourceUrls: string[];
}

/** Oldest retained programme instant for each source, read inside a worker. */
export function getOldestEpgProgramStarts(
    sqlite: BetterSqlite3.Database,
    { sourceUrls }: EpgOldestProgramStartsRequest
): Record<string, string | null> {
    const urls = [
        ...new Set(
            sourceUrls.map((url) => url.trim()).filter((url) => url.length > 0)
        ),
    ];
    const result: Record<string, string | null> = Object.fromEntries(
        urls.map((url) => [url, null])
    );
    if (urls.length === 0) return result;

    const startInstant = epgSqlTimestamp(
        String.raw,
        'start',
        (value) => `unixepoch(${value}, 'subsec')`,
        'xmltv_legacy_epoch(start)'
    );
    let statement: BetterSqlite3.Statement;
    try {
        statement = sqlite.prepare(
            `SELECT ${startInstant} AS startAt
             FROM epg_programs
             WHERE source_url = ? AND ${startInstant} IS NOT NULL
             ORDER BY ${startInstant}
             LIMIT 1`
        );
    } catch {
        return result;
    }

    for (const url of urls) {
        try {
            const row = statement.get(url) as
                { startAt: number | null } | undefined;
            const startAt = Number(row?.startAt);
            if (Number.isFinite(startAt) && startAt > 0) {
                result[url] = new Date(startAt * 1000).toISOString();
            }
        } catch {
            // A source detail badge is advisory; one bad row must not fail freshness.
        }
    }
    return result;
}
