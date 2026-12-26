import { parseEpgTimestamp } from '@iptvnator/shared/epg-parser/time';
import type { Database } from 'better-sqlite3';

export {
    EPG_NAMED_OFFSETS,
    parseXmltvDate,
} from '@iptvnator/shared/epg-parser/time';

/** Used for legacy data in both the read connection and the XMLTV writer. */
export function registerEpgTimestampFunction(db: Database): void {
    db.function('xmltv_legacy_epoch', { deterministic: true }, (value) => {
        if (typeof value !== 'string') return null;
        const epoch = parseEpgTimestamp(value);
        return Number.isFinite(epoch) ? epoch / 1000 : null;
    });
}

/**
 * Unicode-aware lower-casing for channel ids and names; SQLite's LOWER folds
 * ASCII only. Every connection that resolves EPG channel candidates needs it.
 */
export function registerEpgChannelKeyFoldFunction(db: Database): void {
    db.function('epg_fold_channel_key', { deterministic: true }, (value) =>
        typeof value === 'string' ? value.toLowerCase() : null
    );
}

export function epgSqlIsIsoDateTime<T>(
    template: (parts: TemplateStringsArray, ...values: T[]) => T,
    timestamp: T
): T {
    // SQLite accepts some out-of-range days by rolling them forward.
    return template`(${timestamp} GLOB '????-??-??[T ]??:??*'
        AND (substr(${timestamp}, 9, 2) < '29'
             OR date(substr(${timestamp}, 1, 10), '+0 days') = substr(${timestamp}, 1, 10)))`;
}

export function epgSqlHasSubmillisecondDigits<T>(
    template: (parts: TemplateStringsArray, ...values: T[]) => T,
    timestamp: T
): T {
    return template`(${timestamp} GLOB '*.[0-9][0-9][0-9][0-9]*')`;
}

export function epgSqlColonOffset<T>(
    template: (parts: TemplateStringsArray, ...values: T[]) => T,
    timestamp: T
): T {
    return template`CASE
        WHEN substr(${timestamp}, -5) GLOB '[+-][0-9][0-9][0-9][0-9]' THEN
            rtrim(substr(${timestamp}, 1, length(${timestamp}) - 5), char(9, 10, 13, 32))
            || substr(${timestamp}, -5, 3) || ':' || substr(${timestamp}, -2)
    END`;
}

/** Use native SQLite for validated ISO forms, with one fallback for legacy values. */
export function epgSqlTimestamp<T>(
    template: (parts: TemplateStringsArray, ...values: T[]) => T,
    timestamp: T,
    native: (value: T) => T,
    legacy: T
): T {
    const withColonOffset = epgSqlColonOffset(template, timestamp);
    // Let the parser handle midnight spelled as 24:00 and extra precision.
    return template`CASE WHEN ${epgSqlIsIsoDateTime(template, timestamp)}
                       AND substr(${timestamp}, 12, 2) < '24'
                       AND NOT ${epgSqlHasSubmillisecondDigits(template, timestamp)}
                  THEN COALESCE(${native(timestamp)}, ${native(withColonOffset)}, ${legacy})
                  ELSE ${legacy} END`;
}
