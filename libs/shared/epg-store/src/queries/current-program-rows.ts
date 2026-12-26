import { and, getTableColumns, inArray, sql, type SQL } from 'drizzle-orm';
import { type EpgProgramSelectRow, type EpgDatabase } from './read-context';
import {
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
 * binds now three times instead of twice for its UTC prefilter and BETWEEN.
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
                (indexed ? 1 : 0) -
                scopeParameters) /
                (scoped ? 1 : 3)
        )
    );
    const startTime = epgSlotInstant(schema.epgPrograms.start);
    const stopTime = epgSlotInstant(schema.epgPrograms.stop);
    const nowMs = Date.parse(now);
    const { fromSlackIso, toSlackIso } = epgTimePrefilterBounds(nowMs, nowMs);
    const chunkRows: EpgProgramSelectRow[][] = [];
    for (let offset = 0; offset < channelIds.length; offset += chunkSize) {
        const chunk = channelIds.slice(offset, offset + chunkSize);
        const channels = inArray(schema.epgPrograms.channelId, chunk);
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
            })
            .from(schema.epgPrograms);
        const rows = indexed
            ? query.where(rankedCurrentPrograms(where, now))
            : query.where(where).groupBy(schema.epgPrograms.channelId);
        chunkRows.push(await rows.limit(chunk.length));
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
        sql`${start} <= ${instant}`,
        sql`${stop} >= ${instant}`,
        sql`${stop} > ${start}`
    ) as SQL;
}
