import { EpgProgram } from '@iptvnator/shared/interfaces';
import { sql, type SQLWrapper } from 'drizzle-orm';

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
    const whitespace = sql`char(9, 10, 13, 32)`;
    const trimmed = sql`trim(${timestamp}, ${whitespace})`;
    const decimal = sql`instr(${trimmed}, '.')`;
    const fraction = sql`substr(${trimmed}, ${decimal} + 1)`;
    const time = sql`replace(CASE WHEN ${decimal} > 0 AND substr(${fraction}, 4, 1) GLOB '[0-9]'
        THEN substr(${trimmed}, 1, ${decimal} + 3) || ltrim(${fraction}, '0123456789')
        ELSE ${trimmed} END, 't', 'T')`;
    const compactOffset = sql`substr(${trimmed}, -5) GLOB '[+-][0-9][0-9][0-9][0-9]'`;
    const namedZone = sql`upper(substr(${trimmed}, -3))`;
    const removeSuffix = (length: number) =>
        sql`rtrim(substr(${time}, 1, length(${time}) - ${sql.raw(String(length))}), ${whitespace})`;
    return sql`CASE
        WHEN ${epgHasCanonicalTimestampShape(timestamp)}
          OR ${timestamp} GLOB '????-??-??T??:??:??Z' THEN julianday(${timestamp})
        WHEN ${trimmed} GLOB '[0-9][0-9][0-9][0-9]-*' THEN
            julianday(CASE
                WHEN ${namedZone} IN ('UTC', 'GMT', 'BST') THEN
                    ${removeSuffix(3)} || CASE WHEN ${namedZone} = 'BST' THEN '+01:00' ELSE 'Z' END
                WHEN upper(substr(${trimmed}, -2)) = 'UT' THEN ${removeSuffix(2)} || 'Z'
                WHEN ${compactOffset} THEN substr(${time}, 1, length(${time}) - 2) || ':' || substr(${trimmed}, -2)
                ELSE ${time} END)
        WHEN ${trimmed} GLOB '${sql.raw('[0-9]'.repeat(12))}*' THEN ${compactXmltvInstant(trimmed, whitespace)}
    END`;
}

function compactXmltvInstant(timestamp: SQLWrapper, whitespace: SQLWrapper) {
    const date = sql`substr(${timestamp}, 1, 4) || '-' || substr(${timestamp}, 5, 2) || '-' || substr(${timestamp}, 7, 2)`;
    const hasSeconds = sql`substr(${timestamp}, 13, 2) GLOB '[0-9][0-9]'`;
    const seconds = sql`CASE WHEN ${hasSeconds} THEN substr(${timestamp}, 13, 2) ELSE '00' END`;
    const zone = sql`ltrim(substr(${timestamp}, CASE WHEN ${hasSeconds} THEN 15 ELSE 13 END), ${whitespace})`;
    const offset = sql`CASE
        WHEN upper(${zone}) IN ('', 'Z', 'UT', 'UTC', 'GMT') THEN 'Z'
        WHEN upper(${zone}) = 'BST' THEN '+01:00'
        WHEN ${zone} GLOB '[+-][0-9][0-9][0-9][0-9]' THEN substr(${zone}, 1, 3) || ':' || substr(${zone}, 4)
        ELSE ${zone} END`;
    return sql`CASE WHEN date(${date}, '+0 days') = (${date}) THEN
        julianday((${date}) || 'T' || substr(${timestamp}, 9, 2) || ':' || substr(${timestamp}, 11, 2) || ':' || (${seconds}) || (${offset}))
    END`;
}

export function epgHasCanonicalTimestampShape(timestamp: SQLWrapper) {
    return sql`${timestamp} GLOB '????-??-??T??:??:??.???Z'`;
}

/** Use the channel and time-range index for both timestamp spellings. */
export function epgStartBelowBound(
    channels: SQLWrapper,
    start: SQLWrapper,
    toSlackIso: string
) {
    const compactYear = toSlackIso.slice(0, 4) + '0';
    const compactDay = toSlackIso.slice(0, 10).replace(/-/g, '');
    return sql`((${channels} AND ${start} < ${toSlackIso})
        OR (${channels} AND ${start} BETWEEN ${compactYear} AND ${compactDay + '~'}))`;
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
