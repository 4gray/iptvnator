/**
 * Explore "On air" (Settings → Labs → Explore): which graph titles the
 * uploaded XMLTV schedule airs soon, and which Xtream live stream plays them.
 * Read-only, main process, next to the programme search in `epg-db.events`.
 */
import { sql } from 'drizzle-orm';
import { ipcMain } from 'electron';
import { createLogger } from '@iptvnator/shared/logging';
import { getDatabase } from '../../database/connection';
import {
    indexAiringRows,
    indexAiringStreams,
    matchAiringRows,
    normalizeAiringsRequest,
    toAirings,
    type EpgAiringRow,
    type EpgAiringStreamRow,
} from './epg-airings';

const logger = createLogger('EPG DB');

/** One scan serves every graph opened within this long. */
const SCAN_CACHE_MS = 5 * 60 * 1000;
/** Scan buckets: a window starting within the bucket reuses the scan. */
const SCAN_BUCKET_MS = 30 * 60 * 1000;
const SCAN_SPAN_MS = 74 * 60 * 60 * 1000;
/** String prefilter slack for provider offsets (see epg-guide-window.util). */
const SLACK_MS = 48 * 60 * 60 * 1000;
const MAX_SCAN_ROWS = 300_000;

let scanCache: {
    bucket: number;
    at: number;
    index: Map<string, EpgAiringRow[]>;
} | null = null;

async function scanIndex(fromMs: number): Promise<Map<string, EpgAiringRow[]>> {
    const bucket = Math.floor(fromMs / SCAN_BUCKET_MS) * SCAN_BUCKET_MS;
    if (
        scanCache &&
        scanCache.bucket === bucket &&
        Date.now() - scanCache.at < SCAN_CACHE_MS
    ) {
        return scanCache.index;
    }
    const fromIso = new Date(bucket).toISOString();
    const toIso = new Date(bucket + SCAN_SPAN_MS).toISOString();
    const db = await getDatabase();
    const rows = (await db.all(sql`
        SELECT p.channel_id, p.start, p.stop, p.title,
            -- Only one-word titles need these, to confirm the year.
            CASE WHEN instr(trim(p.title), ' ') = 0
                THEN substr(p.description, 1, 300) END AS description,
            CASE WHEN instr(trim(p.title), ' ') = 0
                THEN p.category END AS category,
            c.display_name AS channel_name, c.icon_url AS channel_icon
        FROM epg_programs p
        LEFT JOIN epg_channels c ON c.id = p.channel_id
        WHERE p.start < ${new Date(bucket + SCAN_SPAN_MS + SLACK_MS).toISOString()}
            AND p.stop > ${new Date(bucket - SLACK_MS).toISOString()}
            AND datetime(p.start) < datetime(${toIso})
            AND datetime(p.stop) > datetime(${fromIso})
        LIMIT ${MAX_SCAN_ROWS}
    `)) as EpgAiringRow[];
    const index = indexAiringRows(rows);
    scanCache = { bucket, at: Date.now(), index };
    return index;
}

async function streamsFor(channelIds: string[]) {
    if (!channelIds.length) return new Map();
    const db = await getDatabase();
    const lowered = channelIds.map((id) => id.toLowerCase());
    const rows = (await db.all(sql`
        SELECT ct.epg_channel_id, ct.xtream_id, ct.title,
            ct.poster_url AS logo, cat.playlist_id
        FROM content ct
        JOIN categories cat ON cat.id = ct.category_id
        WHERE ct.type = 'live'
            AND COALESCE(cat.hidden, 0) = 0
            AND COALESCE(cat.locked, 0) = 0
            AND lower(ct.epg_channel_id) IN (${sql.join(
                lowered.map((id) => sql`${id}`),
                sql`, `
            )})
        ORDER BY cat.playlist_id, ct.id
    `)) as EpgAiringStreamRow[];
    return indexAiringStreams(rows);
}

ipcMain.handle('EPG_DB_FIND_AIRINGS', async (_event, request: unknown) => {
    const normalized = normalizeAiringsRequest(request);
    if (!normalized) return {};
    try {
        const matched = matchAiringRows(
            await scanIndex(normalized.fromMs),
            normalized
        );
        const channelIds = new Set<string>();
        for (const rows of Object.values(matched)) {
            for (const row of rows) channelIds.add(row.channel_id);
        }
        return toAirings(matched, await streamsFor([...channelIds]));
    } catch (error) {
        logger.error('Error finding airings:', error);
        throw error;
    }
});
