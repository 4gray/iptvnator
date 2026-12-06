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

/**
 * A programme is only usable once its start/stop are non-empty AND parse to
 * a real instant — a malformed XMLTV timestamp must not reach the renderer
 * as a bogus block.
 */
export function isValidEpgProgram(program: EpgProgram): boolean {
    return Boolean(
        program.start &&
        program.stop &&
        !Number.isNaN(new Date(program.start).getTime()) &&
        !Number.isNaN(new Date(program.stop).getTime())
    );
}

/** Read persisted ISO dates as UTC instants at the renderer's precision. */
export function epgSlotInstant(timestamp: SQLWrapper) {
    const decimal = sql`instr(${timestamp}, '.')`;
    const fraction = sql`substr(${timestamp}, ${decimal} + 1)`;
    return sql`CASE
        WHEN ${timestamp} GLOB '????-??-??T??:??:??.???Z' THEN julianday(${timestamp})
        WHEN ${timestamp} GLOB '[0-9][0-9][0-9][0-9]-*' THEN
            julianday(replace(CASE WHEN ${decimal} > 0 AND substr(${fraction}, 4, 1) GLOB '[0-9]'
                THEN substr(${timestamp}, 1, ${decimal} + 3) || ltrim(${fraction}, '0123456789')
                ELSE ${timestamp} END, 't', 'T'))
    END`;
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
