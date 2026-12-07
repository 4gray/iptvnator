import { EPG_NAMED_OFFSETS, epgSqlTimestamp } from './epg-time';

// Rebuild the index under a new version if the normalization rules change.
export const EPG_START_INSTANT_INDEX = 'idx_epg_programs_start_instant_v1';

const SPACE =
    'char(9,10,11,12,13,32,160,5760,8192,8193,8194,8195,8196,8197,8198,8199,8200,8201,8202,8232,8233,8239,8287,12288,65279)';

function namedOffset(zone: string, length?: number): string {
    const alternatives = Object.entries(EPG_NAMED_OFFSETS)
        .filter(([name]) => length === undefined || name.length === length)
        .map(([name, offset]) => `WHEN '${name}' THEN '${offset}'`);
    return `CASE upper(${zone}) ${alternatives.join(' ')} END`;
}

function compactStart(value: string): string {
    const date = `substr(${value}, 1, 4) || '-' || substr(${value}, 5, 2) || '-' || substr(${value}, 7, 2)`;
    const second = `substr(${value}, 13, 2) GLOB '[0-9][0-9]'`;
    const zone = `ltrim(substr(${value}, CASE WHEN ${second} THEN 15 ELSE 13 END), ${SPACE})`;
    const offset = `COALESCE(${namedOffset(zone)}, CASE
        WHEN ${zone} = '' THEN 'Z'
        WHEN ${zone} GLOB '[+-][0-9][0-9][0-9][0-9]' THEN substr(${zone}, 1, 3) || ':' || substr(${zone}, 4)
        WHEN ${zone} GLOB '[+-][0-9][0-9]:[0-9][0-9]' THEN ${zone}
    END)`;
    return `CASE WHEN date(${date}, '+0 days') = (${date}) THEN
        unixepoch((${date}) || 'T' || substr(${value}, 9, 2) || ':' || substr(${value}, 11, 2)
            || ':' || (CASE WHEN ${second} THEN substr(${value}, 13, 2) ELSE '00' END) || (${offset}), 'subsec')
    END`;
}

function isoWithNamedOffset(value: string): string {
    const date = `substr(${value}, 1, 10)`;
    const named = [3, 2].map(
        (length) =>
            `rtrim(substr(${value}, 1, length(${value}) - ${length}), ${SPACE}) || (${namedOffset(`substr(${value}, -${length})`, length)})`
    );
    return `CASE WHEN (substr(${value}, 9, 2) < '29' OR date(${date}, '+0 days') = ${date})
                       AND ${value} NOT GLOB '*.[0-9][0-9][0-9][0-9]*'
                  THEN unixepoch(COALESCE(${named.join(', ')}), 'subsec') END`;
}

/** An expression usable from any SQLite connection. NULL selects the legacy fallback. */
export function epgStartInstant(column: 'start' | 'p.start'): string {
    const trimmed = `trim(${column}, ${SPACE})`;
    const native = (value: string) => `unixepoch(${value}, 'subsec')`;
    return epgSqlTimestamp<string>(
        String.raw,
        column,
        native,
        `COALESCE(
            CASE WHEN ${column} GLOB '????-??-??[T ]??:??*[A-Za-z][A-Za-z]'
                 THEN ${isoWithNamedOffset(column)} END,
            CASE
                WHEN ${trimmed} GLOB '${'[0-9]'.repeat(12)}*' THEN ${compactStart(trimmed)}
                WHEN ${trimmed} GLOB '????-??-??*' THEN ${epgSqlTimestamp(String.raw, trimmed, native, isoWithNamedOffset(trimmed))}
            END
        )`
    );
}
