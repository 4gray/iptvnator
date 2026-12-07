import type { Database } from 'better-sqlite3';
import {
    CREATE_EPG_START_INSTANT_INDEX,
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
    'hits.stop',
    (value) => `julianday(${value})`,
    "julianday(xmltv_legacy_epoch(hits.stop), 'unixepoch')"
);

// Sort invalid starts last and filter them from the bounded hits. This lets
// SQLite normalize each legacy match once, even before the index is available.
const indexedHits = `
    indexed_hits AS MATERIALIZED (
        SELECT p.*, ${start} AS start_at
        FROM epg_programs p INDEXED BY ${EPG_START_INSTANT_INDEX}
        WHERE ${start} IS NOT NULL AND (${matches})
        ORDER BY ${start}, p.id
        LIMIT @limit
    ), legacy_hits AS MATERIALIZED (
        SELECT p.*, ${legacyStart} AS start_at
        FROM epg_programs p INDEXED BY ${EPG_START_INSTANT_INDEX}
        WHERE ${start} IS NULL AND (${matches})
        ORDER BY start_at NULLS LAST, p.id
        LIMIT @limit
    ), hits AS MATERIALIZED (
        SELECT * FROM indexed_hits UNION ALL SELECT * FROM legacy_hits
        ORDER BY start_at NULLS LAST, id
        LIMIT @limit
    )`;

const unindexedHits = `
    hits AS MATERIALIZED (
        SELECT p.*, ${unindexedStart} AS start_at
        FROM epg_programs p
        WHERE ${matches}
        ORDER BY start_at NULLS LAST, p.id
        LIMIT @limit
    )`;

const pendingBuilds = new WeakSet<Database>();

function scheduleStartIndex(sqlite: Database): void {
    if (pendingBuilds.has(sqlite)) return;

    pendingBuilds.add(sqlite);
    // Let the worker return this search before taking the SQLite write lock.
    setTimeout(() => {
        try {
            if (sqlite.open) sqlite.exec(CREATE_EPG_START_INSTANT_INDEX);
        } catch {
            // Search remains available and can schedule another attempt.
            console.warn('[DB Worker] Could not build the EPG start index');
        } finally {
            pendingBuilds.delete(sqlite);
        }
    }, 1000).unref();
}

export function searchEpgPrograms(
    sqlite: Database,
    { term, limit }: EpgSearchRequest
): ElectronBridgeEpgSearchProgram[] {
    const indexed = hasEpgStartSearchIndex(sqlite);
    // LIKE preserves substring matching for titles, descriptions and categories.
    const rows = sqlite
        .prepare<
            { pattern: string; limit: number },
            ElectronBridgeEpgSearchProgram
        >(
            `
        WITH ${indexed ? indexedHits : unindexedHits}
        SELECT
            hits.channel_id AS channel,
            strftime('%Y-%m-%dT%H:%M:%fZ', hits.start_at, 'unixepoch') AS start,
            COALESCE(strftime('%Y-%m-%dT%H:%M:%fZ', ${stop}), hits.stop) AS stop,
            hits.title, hits.description AS "desc", hits.category,
            hits.icon_url AS iconUrl, hits.rating, hits.episode_num AS episodeNum,
            COALESCE(snapshot.display_name, c.display_name) AS channelName
        FROM hits
        LEFT JOIN epg_channels c ON hits.channel_id = c.id
        LEFT JOIN epg_channel_sources snapshot
            ON hits.channel_id = snapshot.channel_id
            AND hits.source_url = snapshot.source_url
        WHERE hits.start_at IS NOT NULL
        ORDER BY hits.start_at, hits.id
    `
        )
        .all({ pattern: `%${term}%`, limit });

    if (!indexed) scheduleStartIndex(sqlite);
    return rows;
}
