import type BetterSqlite3 from 'better-sqlite3';
import { epgSqlTimestamp } from '@iptvnator/shared/database/epg-time';

/** File-backed coverage contains only unions of actual incoming programme intervals. */
const PREPARE_EPG_COVERAGE = `
    CREATE INDEX IF NOT EXISTS temp.epg_import_programme_times
        ON epg_import_programmes (channel_id, start_at, stop_at);

    DELETE FROM temp.epg_import_coverage;

    INSERT INTO temp.epg_import_coverage (channel_id, start_at, stop_at)
    WITH ordered AS (
        SELECT channel_id, start_at, stop_at,
            MAX(stop_at) OVER (
                PARTITION BY channel_id ORDER BY start_at, stop_at, sequence
                ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING
            ) AS prior_stop
        FROM temp.epg_import_programmes
        WHERE stop_at IS NOT NULL
    ), grouped AS (
        SELECT channel_id, start_at, stop_at,
            SUM(prior_stop IS NULL OR start_at > prior_stop) OVER (
                PARTITION BY channel_id ORDER BY start_at, stop_at
                RANGE UNBOUNDED PRECEDING
            ) AS coverage_group
        FROM ordered
    )
    SELECT channel_id, MIN(start_at), MAX(stop_at)
    FROM grouped
    GROUP BY channel_id, coverage_group;
`;

type Interval = [channel: string, start: number, stop: number];

export function prepareEpgCoverage(
    db: BetterSqlite3.Database,
    checkCancellation: () => void
): void {
    if (process.env['IPTVNATOR_DISABLE_EPG_FAST_IMPORT'] === '1') {
        db.exec(PREPARE_EPG_COVERAGE);
        return;
    }

    // Read only final, deduplicated intervals. The existing unique key
    // orders them by channel and start. A narrow, file-backed snapshot
    // lets us close each page's cursor before writing the merged ranges.
    db.transaction(() => {
        db.exec(`
            DELETE FROM temp.epg_import_coverage;
            CREATE TEMP TABLE epg_import_intervals AS
                SELECT channel_id, start_at, stop_at
                FROM temp.epg_import_programmes
                WHERE stop_at IS NOT NULL
                ORDER BY channel_id, start_at;
        `);
        const page = db
            .prepare<[number], Interval>(
                `
            SELECT channel_id, start_at, stop_at FROM temp.epg_import_intervals
            WHERE rowid > ? ORDER BY rowid LIMIT 1000
        `
            )
            .raw();
        const insert = db.prepare<Interval>(
            'INSERT INTO temp.epg_import_coverage (channel_id, start_at, stop_at) VALUES (?, ?, ?)'
        );
        let current: Interval | undefined;
        // CREATE TABLE AS assigns consecutive rowids in result order.
        let cursor = 0;
        for (;;) {
            checkCancellation();
            const rows = page.all(cursor);
            if (!rows.length) break;
            cursor += rows.length;
            for (const row of rows) {
                if (!current || row[0] !== current[0] || row[1] > current[2]) {
                    if (current) insert.run(...current);
                    current = row;
                } else {
                    current[2] = Math.max(current[2], row[2]);
                }
            }
        }
        if (current) insert.run(...current);
        db.exec('DROP TABLE temp.epg_import_intervals');
    })();
}

function programmeEpoch(value: string): string {
    return epgSqlTimestamp(
        String.raw,
        value,
        (timestamp) => `unixepoch(${timestamp}, 'subsec')`,
        `xmltv_legacy_epoch(${value})`
    );
}

export function retainedProgrammeStart(value: string): string {
    return `COALESCE(${programmeEpoch(value)} >= @archiveCutoff, 0)`;
}

export const DELETE_EXPIRED_EPG_PROGRAMMES = `
    DELETE FROM epg_programs
    WHERE source_url = @sourceUrl AND NOT ${retainedProgrammeStart('start')}
`;

/** Leave repeated start-only entries available for end recovery. */
export const DELETE_EXPIRED_EPG_PROGRAMMES_FOR_IMPORT = `
    ${DELETE_EXPIRED_EPG_PROGRAMMES}
    AND NOT EXISTS (
        SELECT 1 FROM temp.epg_import_programmes AS incoming
        JOIN temp.epg_import_channels AS channel ON channel.channel_id = incoming.channel_id
        WHERE incoming.channel_id = epg_programs.channel_id
          AND incoming.title = epg_programs.title
          AND incoming.start_at = ${programmeEpoch('epg_programs.start')}
          AND incoming.stop_at IS NULL
    )
`;

/** Before adding the unique index, preserve usable ends in legacy exact-key duplicates. */
export const DELETE_DUPLICATE_EPG_PROGRAMMES = `
    DELETE FROM epg_programs WHERE id IN (
        SELECT id FROM (
            SELECT id, ROW_NUMBER() OVER (
                PARTITION BY channel_id, start, title, source_url
                ORDER BY CASE WHEN ${programmeEpoch('stop')} > ${programmeEpoch('start')}
                              THEN ${programmeEpoch('stop')} END DESC,
                         id
            ) AS priority
            FROM epg_programs
        ) WHERE priority > 1
    )
`;

/**
 * For disjoint windows, only the last window starting before the cached end
 * can overlap it. With no valid end, the listing represents its start alone.
 */
export function overlapsIncomingCoverage(
    channelId: string,
    startAt: string,
    endAt: string
): string {
    return `(
        SELECT coverage.stop_at FROM temp.epg_import_coverage AS coverage
        WHERE coverage.channel_id = ${channelId}
          AND coverage.start_at <= COALESCE(${endAt}, ${startAt})
          AND (${endAt} IS NULL OR coverage.start_at < ${endAt})
        ORDER BY coverage.start_at DESC
        LIMIT 1
    ) > ${startAt}`;
}

// Match timestamps by instant and write the canonical UTC input spelling.
// For start-only updates, prefer the latest usable end outside incoming coverage.
export const MATCH_CACHED_EPG_PROGRAMME_KEYS = `
    INSERT INTO temp.epg_import_matches (sequence, priority, cached_id, start, stop)
    WITH matching AS (
        SELECT incoming.sequence, cached.id, cached.channel_id,
            cached.start AS cached_start, cached.stop AS cached_stop,
            incoming.start, incoming.start_at, incoming.stop_at,
            ${programmeEpoch('cached.stop')} AS cached_stop_at
        FROM epg_programs AS cached
        JOIN temp.epg_import_programmes AS incoming
          ON incoming.channel_id = cached.channel_id
         AND incoming.title = cached.title
         AND incoming.start_at = ${programmeEpoch('cached.start')}
        WHERE cached.source_url = @sourceUrl
          AND EXISTS (
              SELECT 1 FROM epg_channel_sources AS channel
              WHERE channel.channel_id = cached.channel_id AND channel.source_url = @sourceUrl
                AND channel.updated_at IS NOT NULL
          )
    ), candidates AS (
        SELECT *,
            CASE
                WHEN stop_at IS NOT NULL THEN cached_stop
                WHEN cached_stop_at > start_at THEN
                    strftime('%Y-%m-%dT%H:%M:%fZ', cached_stop_at, 'unixepoch')
                ELSE ''
            END AS stop,
            ROW_NUMBER() OVER (
                PARTITION BY sequence
                ORDER BY CASE WHEN stop_at IS NULL AND cached_stop_at > start_at
                            THEN COALESCE(${overlapsIncomingCoverage('matched.channel_id', 'matched.start_at', 'matched.cached_stop_at')}, 0)
                            ELSE 0 END,
                         COALESCE(cached_stop_at > start_at, 0) DESC,
                         CASE WHEN stop_at IS NULL AND cached_stop_at > start_at
                              THEN cached_stop_at END DESC,
                         cached_start = start DESC, id DESC
            ) AS priority
        FROM matching AS matched
    )
    SELECT sequence, priority, id, start, stop FROM candidates
    WHERE priority > 1 OR start <> cached_start OR stop <> cached_stop
`;

export const RECONCILE_CACHED_EPG_PROGRAMME_KEYS = `
    DELETE FROM epg_programs WHERE id IN (
        SELECT cached_id FROM temp.epg_import_matches WHERE priority > 1
    );

    UPDATE epg_programs AS cached
    SET start = matches.start, stop = matches.stop
    FROM temp.epg_import_matches AS matches
    WHERE cached.id = matches.cached_id AND matches.priority = 1
      AND (cached.start IS NOT matches.start OR cached.stop IS NOT matches.stop);
`;

export const DELETE_OVERLAPPED_EPG_PROGRAMMES = `
    WITH stored AS (
        SELECT id, channel_id, title, start,
            ${programmeEpoch('start')} AS start_at, ${programmeEpoch('stop')} AS stop_at
        FROM epg_programs
        WHERE source_url = @sourceUrl
          AND EXISTS (
              SELECT 1 FROM epg_channel_sources AS channel
              WHERE channel.channel_id = epg_programs.channel_id AND channel.source_url = @sourceUrl
                AND channel.updated_at IS NOT NULL
          )
    ), cached AS (
        SELECT *, CASE WHEN stop_at > start_at THEN stop_at END AS end_at
        FROM stored WHERE start_at IS NOT NULL
    )
    DELETE FROM epg_programs
    WHERE id IN (
        SELECT cached.id FROM cached
        WHERE NOT EXISTS (
            SELECT 1 FROM temp.epg_import_programmes AS incoming
            WHERE incoming.channel_id = cached.channel_id
              AND incoming.start_at = cached.start_at
              AND incoming.start = cached.start
              AND incoming.title = cached.title
              AND (incoming.stop_at IS NOT NULL OR cached.end_at IS NULL)
        )
        AND ${overlapsIncomingCoverage('cached.channel_id', 'cached.start_at', 'cached.end_at')}
    )
`;
