import { EpgProgram } from '@iptvnator/shared/interfaces';
import { epgSqlTimestamp } from '@iptvnator/shared/database/epg-time';
import type { Database } from 'better-sqlite3';
import { sql, type SQLWrapper } from 'drizzle-orm';
import { epgPrograms } from '@iptvnator/shared/database/schema';

const timeRangeReaders = new WeakMap<Database, boolean>();
// A legacy fraction such as ".12 Z" must reach the exact time comparison.
export const utcMilliseconds = sql.raw(
    "'????-??-??T??:??:??.[0-9][0-9][0-9]Z'"
);

// A freshly moved guide lacks planner statistics. The deduplication index
// omits stop, forcing a table lookup for every historical candidate.
export function useCurrentTimeIndex(
    reader: Database | undefined,
    scoped: boolean
) {
    if (
        !reader ||
        scoped ||
        process.env['IPTVNATOR_DISABLE_EPG_FAST_IMPORT'] === '1'
    ) {
        return false;
    }
    let indexed = timeRangeReaders.get(reader);
    if (indexed === undefined) {
        indexed = !!reader
            .prepare(
                `SELECT 1 FROM main.sqlite_schema
                 WHERE type = 'index' AND tbl_name = 'epg_programs'
                   AND name = 'idx_epg_programs_time_range'
                   AND EXISTS (SELECT 1 FROM main.sqlite_schema WHERE name = 'epg_cache_version')`
            )
            .get();
        timeRangeReaders.set(reader, indexed);
    }
    return indexed;
}

/** Pick one airing per channel before limiting the batch. Rank equivalent
 * slots by their normalized end so all fields come from the same listing. */
export function rankedCurrentPrograms(
    where: SQLWrapper,
    now: string,
    indexed: boolean,
    handoff?: SQLWrapper
) {
    // Canonical UTC strings sort by instant. Keep all other spellings for
    // the exact comparison, including a stop at 24:00 on the preceding day.
    const index = indexed
        ? sql`INDEXED BY idx_epg_programs_time_range`
        : sql.empty();
    const bounds = indexed
        ? sql`
              AND (start <= ${now} OR start NOT GLOB ${utcMilliseconds})
              AND (stop >= ${now} OR stop NOT GLOB ${utcMilliseconds}
                   OR substr(stop, 12, 2) = '24')`
        : sql.empty();
    const beforeHandoff = handoff
        ? sql`AND coalesce(next_start > julianday(${now}), 1)`
        : sql.empty();
    return sql`rowid IN (
        WITH candidates AS (
            SELECT rowid AS id, channel_id, title, source_url,
                   ${epgSlotInstant(epgPrograms.start)} AS starts_at,
                   ${epgSlotInstant(epgPrograms.stop)} AS ends_at,
                   ${handoff ?? sql`NULL`} AS next_start
            FROM ${epgPrograms} ${index}
            WHERE ${where} ${bounds}
        )
        SELECT id FROM (
            SELECT id, row_number() OVER (
                PARTITION BY channel_id
                ORDER BY starts_at, title, coalesce(next_start, ends_at) DESC, source_url, id
            ) AS position
            FROM candidates
            WHERE julianday(${now}) BETWEEN starts_at AND ends_at AND ends_at > starts_at
              ${beforeHandoff}
        ) WHERE position = 1
    )`;
}

/**
 * Shared shape for a raw `epg_programs` row as read by both
 * `EpgQueryService` and `EpgGuideQueryService`. Callers with additional
 * columns (e.g. `id`) satisfy this structurally without extending it.
 */
export interface EpgProgramRow {
    channelId: string;
    start: string;
    stop: string;
    title: string;
    description: string | null;
    category: string | null;
    iconUrl: string | null;
    rating: string | null;
    episodeNum: string | null;
}

/** Maps a raw DB row onto the public `EpgProgram` shape. No validation. */
export function toEpgProgramFromRow(row: EpgProgramRow): EpgProgram {
    return {
        start: row.start,
        stop: row.stop,
        channel: row.channelId,
        title: row.title,
        desc: row.description,
        category: row.category,
        iconUrl: row.iconUrl,
        rating: row.rating,
        episodeNum: row.episodeNum,
    };
}

/** A renderable programme has two valid instants and a positive duration. */
export function isValidEpgProgram(program: EpgProgram): boolean {
    return Date.parse(program.stop) > Date.parse(program.start);
}

/** Read persisted guide dates as UTC instants at the renderer's precision. */
export function epgSlotInstant(timestamp: SQLWrapper) {
    return epgSqlTimestamp(
        sql,
        sql`${timestamp}`,
        (value) => sql`julianday(${value})`,
        sql`julianday(xmltv_legacy_epoch(${timestamp}), 'unixepoch')`
    );
}

export function epgStartRanges(start: SQLWrapper, toSlackIso: string) {
    const compactYear = toSlackIso.slice(0, 4) + '0';
    const compactDay = toSlackIso.slice(0, 10).replace(/-/g, '');
    // Non-ASCII whitespace trimmed by the parser spans U+00A0 through U+FEFF.
    // Such leading prefixes sort after every ordinary date in the index.
    return [
        sql`${start} < ${toSlackIso}`,
        sql`${start} BETWEEN ${compactYear} AND ${compactDay + '~'}`,
        sql`${start} BETWEEN char(160) AND char(65280)`,
    ];
}

/** Use the channel and time-range index for each stored timestamp range. */
export function epgStartBelowBound(
    start: SQLWrapper,
    toSlackIso: string,
    channels?: SQLWrapper
) {
    const channelScope = channels ? sql`${channels} AND ` : sql.empty();
    const ranges = epgStartRanges(start, toSlackIso).map(
        (range) => sql`(${channelScope}${range})`
    );
    return sql`(${sql.join(ranges, sql` OR `)})`;
}

/** Widen the raw stop filter for older strings with leading whitespace. */
export function epgStopAboveBound(stop: SQLWrapper, fromSlackIso: string) {
    return sql`(${stop} > ${fromSlackIso} OR ${stop} < '0')`;
}

/** Serialize the selected instant so legacy spellings cannot change it in JS. */
export function epgSlotUtc(instant: SQLWrapper) {
    return sql<string>`strftime('%Y-%m-%dT%H:%M:%fZ', ${instant})`;
}

export function epgProgrammeSlotKey(program: EpgProgram): string {
    return JSON.stringify([
        program.channel,
        Date.parse(program.start),
        program.title,
    ]);
}
