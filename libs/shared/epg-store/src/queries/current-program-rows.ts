import { and, getTableColumns, inArray, sql, type SQL } from 'drizzle-orm';
import { type EpgProgramSelectRow, type EpgDatabase } from './read-context';
import {
    utcMilliseconds,
    rankedCurrentPrograms,
    useCurrentTimeIndex,
    epgSlotInstant,
    epgSlotUtc,
    epgStartBelowBound,
    epgStopAboveBound,
} from './epg-program-row.util';
import { epgTimePrefilterBounds } from './epg-guide-window.util';
import { withProgramSourceScope } from './read-scope';
import * as schema from '@iptvnator/shared/database/schema';

/** SQLite's default `SQLITE_LIMIT_VARIABLE_NUMBER`. */
const SQLITE_MAX_BOUND_PARAMETERS = 32_766;

/**
 * Bound parameters every current-programme query adds besides the channel ids:
 * the exact and widened airing bounds plus the LIMIT. The indexed query
 * binds now four times instead of twice for its UTC prefilter and BETWEEN.
 * Source scope adds one per URL, or the legacy-source condition's single `''`.
 */
const CURRENT_PROGRAM_FIXED_PARAMETERS = 7;

export async function selectCurrentProgramsForChannelIds(
    db: EpgDatabase,
    channelIds: string[],
    now: string,
    sourceUrls: string[],
    options: { legacyOnly?: boolean } = {}
): Promise<EpgProgramSelectRow[]> {
    if (channelIds.length === 0) {
        return [];
    }
    if (options.legacyOnly && sourceUrls.length === 0) {
        return [];
    }

    // Scoped reads bind the ids once to seek by (source_url, channel_id).
    // Unscoped reads bind the ids inside each start range.
    const scoped = sourceUrls.length > 0;
    const indexed = useCurrentTimeIndex(db.$client, scoped);
    const scopeParameters = options.legacyOnly ? 1 : sourceUrls.length;
    const chunkSize = Math.max(
        1,
        Math.floor(
            (SQLITE_MAX_BOUND_PARAMETERS -
                CURRENT_PROGRAM_FIXED_PARAMETERS -
                (indexed ? 2 : 0) -
                scopeParameters) /
                (scoped ? 1 : 3)
        )
    );
    const startTime = epgSlotInstant(schema.epgPrograms.start);
    const stopTime = epgSlotInstant(schema.epgPrograms.stop);
    const handoff = sharedEndHandoff();
    const beforeHandoff = sql`coalesce(${handoff} > julianday(${now}), 1)`;
    const nowMs = Date.parse(now);
    const { fromSlackIso, toSlackIso } = epgTimePrefilterBounds(nowMs, nowMs);
    const chunkRows: EpgProgramSelectRow[][] = [];
    for (let offset = 0; offset < channelIds.length; offset += chunkSize) {
        const chunk = channelIds.slice(offset, offset + chunkSize);
        const select = (ids: string[], filter?: SQL) => {
            const channels = inArray(schema.epgPrograms.channelId, ids);
            const where = withProgramSourceScope(
                and(
                    scoped ? channels : undefined,
                    epgStartBelowBound(
                        schema.epgPrograms.start,
                        toSlackIso,
                        scoped ? undefined : channels
                    ),
                    epgStopAboveBound(schema.epgPrograms.stop, fromSlackIso),
                    indexed ? undefined : isAiringAt(startTime, stopTime, now)
                ) as SQL,
                sourceUrls,
                options
            );
            const query = db
                .select({
                    ...getTableColumns(schema.epgPrograms),
                    start: epgSlotUtc(startTime),
                    stop: epgSlotUtc(stopTime),
                    nextStart: epgSlotUtc(handoff),
                })
                .from(schema.epgPrograms);
            const rows = indexed
                ? query.where(rankedCurrentPrograms(where, now, filter))
                : query
                      .where(and(where, filter))
                      .groupBy(schema.epgPrograms.channelId);
            return rows.limit(ids.length);
        };
        // Only overlapping schedules need to exclude a superseded winner
        // before ranking. Ordinary batches look ahead once per returned row.
        const superseded: string[] = [];
        const rows = (await select(chunk)).filter((row) => {
            if (!row.nextStart || row.nextStart > now) return true;
            superseded.push(row.channelId);
            return false;
        });
        if (superseded.length)
            rows.push(...(await select(superseded, beforeHandoff)));
        for (const row of rows) {
            if (row.nextStart) row.stop = row.nextStart;
        }
        chunkRows.push(rows);
    }
    return chunkRows.flat();
}

/**
 * Timezone-aware "currently airing at `now`" predicate. EPG start/stop are
 * stored as ISO strings that often carry a UTC offset (e.g. `+03:00`) while
 * `now` is built as UTC (`new Date().toISOString()`, `…Z`). A raw string
 * comparison is lexical and therefore wrong by the offset. Use the same
 * normalized instants as the schedule and preserve inclusive endpoints.
 */
function isAiringAt(start: SQL, stop: SQL, now: string): SQL {
    const instant = sql`julianday(${now})`;
    return and(
        sql`${instant} BETWEEN ${start} AND ${stop}`,
        sql`${stop} > ${start}`
    ) as SQL;
}

/** Only the next distinct slot can shorten an airing. Keep the ordinary
 * inclusive stop when there is no such handoff. */
function sharedEndHandoff() {
    const start = epgSlotInstant(sql`n.start`);
    const stop = epgSlotInstant(sql`n.stop`);
    const from = epgSlotInstant(sql`epg_programs.start`);
    const to = epgSlotInstant(sql`epg_programs.stop`);
    // Separate seeks keep the channel/start index usable for ISO, compact
    // and whitespace-prefixed dates. Allow a day either way for offsets.
    const range = (bounds: SQL) => sql`
        SELECT slot.start, slot.stop FROM bounds CROSS JOIN epg_programs AS slot
        WHERE slot.channel_id = epg_programs.channel_id
          AND slot.source_url IS epg_programs.source_url AND ${bounds}`;
    return sql`(
        WITH bounds AS MATERIALIZED (
            SELECT ${epgSlotUtc(from)} AS lo, ${epgSlotUtc(to)} AS hi
        )
        SELECT CASE WHEN max(${stop} = ${to}) THEN ${start} END
        FROM (
            ${range(sql`slot.start BETWEEN date(lo, '-1 day') AND date(hi, '+2 days')
                AND ((slot.start > lo AND slot.start < hi)
                     OR slot.start NOT GLOB ${utcMilliseconds}
                     OR substr(slot.start, 12, 2) = '24')`)}
            UNION ALL
            ${range(sql`slot.start BETWEEN strftime('%Y%m%d', lo, '-1 day') AND strftime('%Y%m%d', hi, '+2 days')`)}
            UNION ALL
            ${range(sql`slot.start < '0'`)}
            UNION ALL
            ${range(sql`slot.start BETWEEN char(160) AND char(65280)`)}
        ) n
        WHERE ${start} > ${from} AND ${start} < ${to} AND ${stop} > ${start}
        GROUP BY ${start}
        ORDER BY ${start} LIMIT 1
    )`;
}
