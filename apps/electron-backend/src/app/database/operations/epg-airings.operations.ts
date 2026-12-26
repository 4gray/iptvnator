/**
 * Explore "On air" (Settings → Labs → Explore): which graph titles the
 * uploaded XMLTV schedule airs soon, and which Xtream live stream plays them.
 * Runs in the read-only EPG worker, like the programme search, so a scan of a
 * large guide never blocks Electron's main thread.
 */
import type BetterSqlite3 from 'better-sqlite3';
import type {
    ElectronBridgeEpgAiring,
    ElectronBridgeEpgAiringsRequest,
} from '@iptvnator/shared/interfaces';
import {
    readXtreamHiddenTests,
    xtreamChannelIdentity,
} from '../channel-visibility-state';
import {
    indexAiringRows,
    indexAiringStreams,
    matchAiringRows,
    toAirings,
    type EpgAiringRow,
    type EpgAiringStreamRow,
} from './epg-airings';

/** One scan serves every graph opened within this long. */
const SCAN_CACHE_MS = 5 * 60 * 1000;
/** Scan buckets: a window starting within the bucket reuses the scan. */
const SCAN_BUCKET_MS = 30 * 60 * 1000;
const SCAN_SPAN_MS = 74 * 60 * 60 * 1000;
/** String prefilter slack for provider offsets (see epg-guide-window.util). */
const SLACK_MS = 48 * 60 * 60 * 1000;
const MAX_SCAN_ROWS = 300_000;

const SCAN_SQL = `
    SELECT p.channel_id, p.start, p.stop, p.title,
        -- Only one-word titles need these, to confirm the year.
        CASE WHEN instr(trim(p.title), ' ') = 0
            THEN substr(p.description, 1, 300) END AS description,
        CASE WHEN instr(trim(p.title), ' ') = 0
            THEN p.category END AS category,
        c.display_name AS channel_name, c.icon_url AS channel_icon
    FROM epg_programs p
    LEFT JOIN epg_channels c ON c.id = p.channel_id
    WHERE p.start < @before AND p.stop > @after
        AND datetime(p.start) < datetime(@to)
        AND datetime(p.stop) > datetime(@from)
    LIMIT ${MAX_SCAN_ROWS}`;

let scanCache: {
    sqlite: BetterSqlite3.Database;
    bucket: number;
    at: number;
    index: Map<string, EpgAiringRow[]>;
} | null = null;

function scanIndex(
    sqlite: BetterSqlite3.Database,
    fromMs: number,
    nowMs: number
): Map<string, EpgAiringRow[]> {
    const bucket = Math.floor(fromMs / SCAN_BUCKET_MS) * SCAN_BUCKET_MS;
    if (
        scanCache?.sqlite === sqlite &&
        scanCache.bucket === bucket &&
        nowMs - scanCache.at < SCAN_CACHE_MS
    ) {
        return scanCache.index;
    }
    const iso = (ms: number) => new Date(ms).toISOString();
    const rows = sqlite.prepare(SCAN_SQL).all({
        before: iso(bucket + SCAN_SPAN_MS + SLACK_MS),
        after: iso(bucket - SLACK_MS),
        to: iso(bucket + SCAN_SPAN_MS),
        from: iso(bucket),
    }) as EpgAiringRow[];
    const index = indexAiringRows(rows);
    scanCache = { sqlite, bucket, at: nowMs, index };
    return index;
}

function streamsFor(
    sqlite: BetterSqlite3.Database,
    channelIds: string[],
    lockActive: boolean
) {
    if (!channelIds.length) return new Map();
    // The stored flag only withholds while the lock is on (no PIN entered).
    const unlocked = lockActive ? 'AND COALESCE(cat.locked, 0) = 0' : '';
    const rows = sqlite
        .prepare(
            `SELECT ct.epg_channel_id, ct.xtream_id, ct.title,
                ct.poster_url AS logo, cat.playlist_id,
                cat.xtream_id AS category_xtream_id
            FROM content ct
            JOIN categories cat ON cat.id = ct.category_id
            WHERE ct.type = 'live'
                AND COALESCE(cat.hidden, 0) = 0
                ${unlocked}
                AND lower(ct.epg_channel_id) IN (${channelIds.map(() => '?').join(', ')})
            ORDER BY cat.playlist_id, ct.id`
        )
        .all(
            ...channelIds.map((id) => id.toLowerCase())
        ) as (EpgAiringStreamRow & { category_xtream_id: number })[];
    const hidden = readXtreamHiddenTests(sqlite);
    return indexAiringStreams(
        rows.filter(
            (row) =>
                !hidden.get(row.playlist_id)?.(
                    xtreamChannelIdentity(
                        row.xtream_id,
                        row.title,
                        row.category_xtream_id
                    )
                )
        )
    );
}

/** The request plus the lock state the main process holds for this moment. */
export type EpgAiringsWorkerRequest = ElectronBridgeEpgAiringsRequest & {
    /** This worker gets no lock updates, so main sends the state each time. */
    parentalLockActive?: boolean;
};

/** Airings by query key for a request the main process already sanitised. */
export function findEpgAirings(
    sqlite: BetterSqlite3.Database,
    request: EpgAiringsWorkerRequest,
    nowMs = Date.now()
): Record<string, ElectronBridgeEpgAiring[]> {
    const matched = matchAiringRows(
        scanIndex(sqlite, request.fromMs, nowMs),
        request
    );
    const channelIds = new Set<string>();
    for (const rows of Object.values(matched)) {
        for (const row of rows) channelIds.add(row.channel_id);
    }
    // A missing state withholds, as a newly added surface must.
    const lockActive = request.parentalLockActive !== false;
    return toAirings(matched, streamsFor(sqlite, [...channelIds], lockActive));
}
