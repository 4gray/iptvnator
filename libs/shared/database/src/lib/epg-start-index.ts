export const EPG_UTC_MILLISECOND_PATTERN = '????-??-??T??:??:??.???Z';
export const EPG_UTC_SECOND_PATTERN = '????-??-??T??:??:??Z';
export const EPG_LEGACY_START_INDEX = 'idx_epg_programs_legacy_start';

/** Use the same literal predicate in the index definition and in its queries. */
export function epgLegacyStartPredicate(column: 'start' | 'p.start'): string {
    return `${column} NOT GLOB '${EPG_UTC_MILLISECOND_PATTERN}' AND ${column} NOT GLOB '${EPG_UTC_SECOND_PATTERN}'`;
}
