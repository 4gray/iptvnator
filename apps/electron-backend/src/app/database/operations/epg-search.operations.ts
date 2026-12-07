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

const programmeDetails = `
    SELECT
        p.source_url AS sourceUrl,
        p.channel_id AS channel,
        strftime('%Y-%m-%dT%H:%M:%fZ', @startAt, 'unixepoch') AS start,
        COALESCE(strftime('%Y-%m-%dT%H:%M:%fZ', ${stop}), p.stop) AS stop,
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
        const candidates = sqlite.prepare<
            { pattern: string },
            { id: number; start_at: number | null }
        >(indexed ? indexedCandidates : unindexedCandidates);
        const details = sqlite.prepare<
            { id: number; startAt: number },
            ElectronBridgeEpgSearchProgram & { sourceUrl: string | null }
        >(programmeDetails);
        const results: ElectronBridgeEpgSearchProgram[] = [];
        const seen = new Set<string>();

        // Stream narrow candidates in time order. Invalid starts sort last,
        // and equivalent spellings only take one slot within each source.
        for (const { id, start_at: startAt } of candidates.iterate({
            pattern: `%${term}%`,
        })) {
            if (startAt === null) break;

            const row = details.get({ id, startAt });
            if (!row) continue;
            const { sourceUrl, ...programme } = row;
            const key = JSON.stringify([
                sourceUrl,
                programme.channel,
                programme.start,
                programme.title,
            ]);
            if (seen.has(key)) continue;

            seen.add(key);
            results.push(programme);
            if (results.length === limit) break;
        }

        return results;
    })();
}
