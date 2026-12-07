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
    (value) => `julianday(${value})`,
    "julianday(xmltv_legacy_epoch(p.stop), 'unixepoch')"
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

type SearchCandidate = { id: number; start_at: number | null };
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
    const day = new Date((upper + MAX_OFFSET_SECONDS) * 1000)
        .toISOString()
        .slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return undefined;

    return {
        isoEnd: day + '~',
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
        yield* sample;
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
            for (const candidate of page) {
                if (candidate.start_at === null) break;
                if (bound !== null && candidate.start_at > bound) {
                    passedBound = true;
                    break;
                }
                afterStart = candidate.start_at;
                afterId = candidate.id;
                yield candidate;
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

const programmeDetails = `
    SELECT
        p.source_url AS sourceUrl,
        p.channel_id AS channel,
        strftime('%Y-%m-%dT%H:%M:%fZ', @startAt, 'unixepoch') AS start,
        strftime('%Y-%m-%dT%H:%M:%fZ', ${stop}) AS normalizedStop,
        p.title, p.description AS "desc", p.category,
        p.icon_url AS iconUrl, p.rating, p.episode_num AS episodeNum,
        COALESCE(snapshot.display_name, c.display_name) AS channelName
    FROM epg_programs p
    LEFT JOIN epg_channels c ON p.channel_id = c.id
    LEFT JOIN epg_channel_sources snapshot
        ON p.channel_id = snapshot.channel_id AND p.source_url = snapshot.source_url
    WHERE p.id = @id
`;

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
            Omit<ElectronBridgeEpgSearchProgram, 'stop'> & {
                sourceUrl: string | null;
                normalizedStop: string | null;
            }
        >(programmeDetails);
        const results: ElectronBridgeEpgSearchProgram[] = [];
        const slots = new Map<
            string,
            { index: number; hasValidEnd: boolean }
        >();
        let finalStart: number | undefined;
        let currentStart: number | undefined;
        let missingEnds = 0;

        // Stream narrow candidates in time order. Invalid starts sort last,
        // and equivalent spellings only take one slot within each source.
        for (const { id, start_at: startAt } of candidates) {
            if (
                startAt === null ||
                (finalStart !== undefined && startAt !== finalStart)
            )
                break;

            if (startAt !== currentStart) {
                currentStart = startAt;
                missingEnds = 0;
            }

            const row = details.get({ id, startAt });
            if (!row) continue;
            const { sourceUrl, normalizedStop, ...fields } = row;
            const stop =
                normalizedStop &&
                Date.parse(normalizedStop) > Date.parse(fields.start)
                    ? normalizedStop
                    : '';
            const programme = { ...fields, stop };
            const hasValidEnd = stop !== '';
            const key = JSON.stringify([
                sourceUrl,
                programme.channel,
                programme.start,
                programme.title,
            ]);
            const slot = slots.get(key);
            if (slot) {
                if (hasValidEnd && !slot.hasValidEnd) {
                    results[slot.index] = programme;
                    slot.hasValidEnd = true;
                    missingEnds--;
                    if (finalStart !== undefined && missingEnds === 0) break;
                }
                continue;
            }

            // Even after filling the limit, finish this instant so a later copy
            // can supply a valid end for one of the selected slots.
            if (finalStart !== undefined) continue;
            slots.set(key, { index: results.length, hasValidEnd });
            results.push(programme);
            if (!hasValidEnd) missingEnds++;
            if (results.length === limit) {
                if (missingEnds === 0) break;
                finalStart = startAt;
            }
        }

        return results;
    })();
}
