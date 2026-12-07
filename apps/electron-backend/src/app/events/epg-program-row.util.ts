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

/** Read persisted ISO dates as UTC instants at the renderer's precision. */
export function epgSlotInstant(timestamp: SQLWrapper) {
    const decimal = sql`instr(${timestamp}, '.')`;
    const fraction = sql`substr(${timestamp}, ${decimal} + 1)`;
    const time = sql`replace(CASE WHEN ${decimal} > 0 AND substr(${fraction}, 4, 1) GLOB '[0-9]'
        THEN substr(${timestamp}, 1, ${decimal} + 3) || ltrim(${fraction}, '0123456789')
        ELSE ${timestamp} END, 't', 'T')`;
    const compactOffset = sql`substr(${timestamp}, -5) GLOB '[+-][0-9][0-9][0-9][0-9]'`;
    return sql`CASE
        WHEN ${epgHasCanonicalTimestampShape(timestamp)}
          OR ${timestamp} GLOB '????-??-??T??:??:??Z' THEN julianday(${timestamp})
        WHEN ${timestamp} GLOB '[0-9][0-9][0-9][0-9]-*' THEN
            julianday(CASE WHEN ${compactOffset}
                THEN substr(${time}, 1, length(${time}) - 2) || ':' || substr(${timestamp}, -2)
                ELSE ${time} END)
    END`;
}

export function epgHasCanonicalTimestampShape(timestamp: SQLWrapper) {
    return sql`${timestamp} GLOB '????-??-??T??:??:??.???Z'`;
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
