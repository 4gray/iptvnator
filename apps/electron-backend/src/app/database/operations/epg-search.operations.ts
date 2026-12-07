import type { Database } from 'better-sqlite3';
import {
    EPG_START_INSTANT_INDEX,
    epgStartInstant,
    hasEpgStartSearchIndex,
} from '@iptvnator/shared/database';
import { epgSqlTimestamp } from '@iptvnator/shared/database/epg-time';
import type { ElectronBridgeEpgSearchProgram } from '@iptvnator/shared/interfaces';

export interface EpgSearchRequest {
    term: string;
    limit: number;
}

const matches = `p.title LIKE @pattern
    OR p.description LIKE @pattern OR p.category LIKE @pattern`;
const start = epgStartInstant('p.start');
const legacyStart = 'xmltv_legacy_epoch(p.start)';
const unindexedStart = epgSqlTimestamp(
    String.raw,
    'p.start',
    (value) => `unixepoch(${value}, 'subsec')`,
    legacyStart
);
const stop = epgSqlTimestamp(
    String.raw,
    'p.stop',
    (value) => `unixepoch(${value}, 'subsec')`,
    'xmltv_legacy_epoch(p.stop)'
);

const indexedCandidates = `
    SELECT p.id, ${start} AS start_at
    FROM epg_programs p INDEXED BY ${EPG_START_INSTANT_INDEX}
    WHERE ${start} IS NOT NULL AND (${matches})
    UNION ALL
    SELECT p.id, ${legacyStart} AS start_at
    FROM epg_programs p INDEXED BY ${EPG_START_INSTANT_INDEX}
    WHERE ${start} IS NULL AND (${matches})
    ORDER BY start_at NULLS LAST, id
`;

const unindexedCandidates = `
    SELECT p.id, ${unindexedStart} AS start_at
    FROM epg_programs p
    WHERE ${matches}
    ORDER BY start_at NULLS LAST, id
`;

type SearchCandidate = {
    id: number;
    start_at: number | null;
    lastAtStart?: boolean;
};
type SearchPattern = { pattern: string };
type SearchPage = SearchPattern & {
    afterStart: number | null;
    afterId: number;
    pageSize: number;
};
type RawDateBounds = {
    isoEnd: string;
    compactYear: string;
    compactEnd: string;
};

const SEARCH_PAGE_SIZE = 128;
const MAX_OFFSET_SECONDS = 86_400;

const boundProbe = `
    WITH raw_candidates AS MATERIALIZED (
        SELECT p.id, p.start
        FROM epg_programs p
        WHERE ${matches}
        ORDER BY p.start, p.id
        LIMIT @pageSize
    )
    SELECT p.id, ${unindexedStart} AS start_at
    FROM raw_candidates p
    ORDER BY start_at NULLS LAST, id
`;

function candidatePages(rawRange = ''): string {
    return `
        SELECT p.id, ${unindexedStart} AS start_at
        FROM epg_programs p
        WHERE (${matches}) ${rawRange}
          AND (@afterStart IS NULL OR (start_at, p.id) > (@afterStart, @afterId))
        ORDER BY start_at NULLS LAST, id
        LIMIT @pageSize
    `;
}

const boundedCandidates = candidatePages(`
    AND (
        p.start < @isoEnd
        OR p.start BETWEEN @compactYear AND @compactEnd
        OR (p.start >= char(160) AND p.start < char(65280))
    )
`);

const allCandidatePages = candidatePages();

function rawDateBounds(upper: number): RawDateBounds | undefined {
    // ISO and compact dates carry the wall date before the zone. Allow a full
    // day for offsets, and include all leading-whitespace legacy spellings.
    const wallDayEnd = (upper + MAX_OFFSET_SECONDS) * 1000;
    const day = new Date(wallDayEnd).toISOString().slice(0, 10);
    const nextDay = new Date(wallDayEnd + 86_400_000)
        .toISOString()
        .slice(0, 10);
    const isoDate = /^\d{4}-\d{2}-\d{2}$/;
    if (!isoDate.test(day) || !isoDate.test(nextDay)) return undefined;

    return {
        isoEnd: nextDay,
        compactYear: day.slice(0, 4) + '0',
        compactEnd: day.replace(/-/g, '') + '~',
    };
}

function* unindexedPages(
    sqlite: Database,
    pattern: string
): IterableIterator<SearchCandidate> {
    const sample = sqlite
        .prepare<SearchPattern & { pageSize: number }, SearchCandidate>(
            boundProbe
        )
        .all({ pattern, pageSize: SEARCH_PAGE_SIZE });
    if (sample.length < SEARCH_PAGE_SIZE) {
        for (const [index, candidate] of sample.entries()) {
            yield {
                ...candidate,
                lastAtStart: sample[index + 1]?.start_at !== candidate.start_at,
            };
        }
        return;
    }

    const upper =
        sample.filter(({ start_at }) => start_at !== null).at(-1)?.start_at ??
        null;
    const bounds = upper === null ? undefined : rawDateBounds(upper);
    let afterStart: number | null = null;
    let afterId = 0;

    // The sample provides an optional upper bound. If it contains too few
    // distinct slots, resume with the whole cache from the same cursor.
    const passes = bounds && upper !== null ? [upper, null] : [null];
    for (const bound of passes) {
        const statement =
            bound === null
                ? sqlite.prepare<SearchPage, SearchCandidate>(allCandidatePages)
                : sqlite.prepare<
                      SearchPage & Partial<RawDateBounds>,
                      SearchCandidate
                  >(boundedCandidates);
        const range = bound === null ? {} : bounds;
        for (;;) {
            const page = statement.all({
                pattern,
                pageSize: SEARCH_PAGE_SIZE,
                afterStart,
                afterId,
                ...range,
            });

            let passedBound = false;
            for (const [index, candidate] of page.entries()) {
                if (candidate.start_at === null) break;
                if (bound !== null && candidate.start_at > bound) {
                    passedBound = true;
                    break;
                }
                afterStart = candidate.start_at;
                afterId = candidate.id;
                const next = page[index + 1];
                yield {
                    ...candidate,
                    lastAtStart: next
                        ? next.start_at !== candidate.start_at
                        : page.length < SEARCH_PAGE_SIZE,
                };
            }
            if (
                passedBound ||
                page.length < SEARCH_PAGE_SIZE ||
                page.at(-1)?.start_at === null
            )
                break;
        }
    }
}

type ProgrammeRow = Omit<ElectronBridgeEpgSearchProgram, 'stop'> & {
    sourceUrl: string | null;
    normalizedStop: string | null;
};
type SearchSlot = { index: number; sourceUrl: string | null };

const programmeProjection = `
    SELECT
        p.source_url AS sourceUrl,
        p.channel_id AS channel,
        strftime('%Y-%m-%dT%H:%M:%fZ', @startAt, 'unixepoch') AS start,
        strftime('%Y-%m-%dT%H:%M:%fZ', ${stop}, 'unixepoch') AS normalizedStop,
        p.title, p.description AS "desc", p.category,
        p.icon_url AS iconUrl, p.rating, p.episode_num AS episodeNum,
        COALESCE(snapshot.display_name, c.display_name) AS channelName
    FROM epg_programs p
    LEFT JOIN epg_channels c ON p.channel_id = c.id
    LEFT JOIN epg_channel_sources snapshot
        ON p.channel_id = snapshot.channel_id AND p.source_url = snapshot.source_url
`;

const programmeDetails = `${programmeProjection} WHERE p.id = @id`;

const timedCopy = `${programmeProjection}
    WHERE p.channel_id = @channel AND p.source_url IS @sourceUrl AND p.title = @title
      AND p.stop <> '' AND (${matches})
      AND ${unindexedStart} = @startAt
      AND ${stop} > @startAt
    ORDER BY p.id
    LIMIT 1
`;

function searchProgramme(row: ProgrammeRow): ElectronBridgeEpgSearchProgram {
    const { sourceUrl, normalizedStop, ...programme } = row;
    const stop =
        normalizedStop &&
        Date.parse(normalizedStop) > Date.parse(programme.start)
            ? normalizedStop
            : '';
    return { ...programme, stop };
}

function recoverBoundaryEndTimes(
    sqlite: Database,
    pattern: string,
    startAt: number,
    slots: Iterable<SearchSlot>,
    results: ElectronBridgeEpgSearchProgram[]
): void {
    // At the limit all earlier start times have been exhausted. Look up only
    // the selected slots at this instant whose end still needs a timed copy.
    const lookup = sqlite.prepare<
        SearchPattern & {
            sourceUrl: string | null;
            channel: string;
            title: string;
            startAt: number;
        },
        ProgrammeRow
    >(timedCopy);
    for (const { index, sourceUrl } of slots) {
        const { channel, title, stop } = results[index];
        if (stop) continue;

        const copy = lookup.get({
            pattern,
            sourceUrl,
            channel,
            title,
            startAt,
        });
        if (copy) results[index] = searchProgramme(copy);
    }
}

export function searchEpgPrograms(
    sqlite: Database,
    { term, limit }: EpgSearchRequest
): ElectronBridgeEpgSearchProgram[] {
    if (!Number.isSafeInteger(limit))
        throw new Error('Invalid EPG search limit');
    if (limit === 0) return [];

    // Keep the candidate scan and detail lookups on one read snapshot.
    return sqlite.transaction(() => {
        const indexed = hasEpgStartSearchIndex(sqlite);
        const pattern = `%${term}%`;
        const candidates =
            !indexed && limit > 0
                ? unindexedPages(sqlite, pattern)
                : sqlite
                      .prepare<SearchPattern, SearchCandidate>(
                          indexed ? indexedCandidates : unindexedCandidates
                      )
                      .iterate({ pattern });
        const details = sqlite.prepare<
            { id: number; startAt: number },
            ProgrammeRow
        >(programmeDetails);
        const results: ElectronBridgeEpgSearchProgram[] = [];
        const slots = new Map<string, SearchSlot>();
        let currentStart: number | undefined;
        let lookupBoundaryEnds = false;

        // Invalid starts sort last. Equivalent spellings share one slot
        // within each source and start instant.
        for (const { id, start_at: startAt, lastAtStart } of candidates) {
            if (startAt === null) break;

            if (startAt !== currentStart) {
                currentStart = startAt;
                slots.clear();
            }

            const row = details.get({ id, startAt });
            if (!row) continue;
            const programme = searchProgramme(row);
            const key = JSON.stringify([
                row.sourceUrl,
                programme.channel,
                programme.title,
            ]);
            const slot = slots.get(key);
            if (slot) {
                if (programme.stop && !results[slot.index].stop) {
                    results[slot.index] = programme;
                }
                continue;
            }

            slots.set(key, { index: results.length, sourceUrl: row.sourceUrl });
            results.push(programme);
            if (results.length === limit) {
                lookupBoundaryEnds = !lastAtStart;
                break;
            }
        }

        if (lookupBoundaryEnds && currentStart !== undefined) {
            recoverBoundaryEndTimes(
                sqlite,
                pattern,
                currentStart,
                slots.values(),
                results
            );
        }

        return results;
    })();
}
