/**
 * EPG Database IPC event handlers
 *
 * Only the full-text programme search is exposed to the renderer
 * (`window.electron.searchEpgPrograms`). All other EPG persistence and
 * lookups run through the EPG worker (`workers/epg-database.ts`) and
 * `epg-query.service.ts` handlers registered in `epg.events.ts`.
 */

import { sql } from 'drizzle-orm';
import { ipcMain } from 'electron';
import type { ElectronBridgeEpgSearchProgram } from '@iptvnator/shared/interfaces';
import { getDatabase } from '../../database/connection';
import { EPG_TIMESTAMP_SLACK_DAYS } from '../epg-guide-window.util';
import {
    epgHasCanonicalTimestampShape,
    epgSlotInstant,
    epgSlotUtc,
} from '../epg-program-row.util';

/** Raw `epg_programs` columns as `db.all` returns them, plus the joined channel name. */
interface EpgSearchRow {
    channel_id: string;
    start: string;
    stop: string;
    title: string;
    description: string | null;
    category: string | null;
    icon_url: string | null;
    rating: string | null;
    episode_num: string | null;
    channel_name: string | null;
}

/**
 * `db.all` hands back snake_case columns; the bridge promises the public
 * `EpgProgram` shape (`channel`, `desc`, `iconUrl`, …), so map here or every
 * consumer sees `program.channel === undefined`.
 */
export function toSearchProgram(
    row: EpgSearchRow
): ElectronBridgeEpgSearchProgram {
    return {
        start: row.start,
        stop: row.stop,
        channel: row.channel_id,
        title: row.title,
        desc: row.description,
        category: row.category,
        iconUrl: row.icon_url,
        rating: row.rating,
        episodeNum: row.episode_num,
        channelName: row.channel_name ?? null,
    };
}

const loggerLabel = '[EPG DB]';

/**
 * Search EPG programmes with LIKE substring matching and channel names.
 */
ipcMain.handle(
    'EPG_DB_SEARCH_PROGRAMS',
    async (_event, searchTerm: string, limit = 50) => {
        try {
            const db = await getDatabase();
            const trimmedTerm = searchTerm.trim();

            if (!trimmedTerm) {
                return [];
            }

            // Use LIKE for substring matching (works better with Cyrillic)
            // This is more intuitive for users expecting exact substring matches
            const likePattern = `%${trimmedTerm}%`;

            const matches = sql`p.title LIKE ${likePattern}
                OR p.description LIKE ${likePattern}
                OR p.category LIKE ${likePattern}`;
            const startTime = epgSlotInstant(sql`p.start`);
            // The first valid hits bound the start of the final hit. Widen
            // that bound to account for offsets and reuse the start index.
            // Evaluate timestamps only after matching text so sparse searches
            // can reuse the first scan without parsing the whole guide.
            const results = (await db.all(sql`
                WITH first_hits AS MATERIALIZED (
                    SELECT p.*, ${startTime} AS start_at
                    FROM epg_programs p
                    WHERE (CASE WHEN ${matches} THEN ${startTime} END) IS NOT NULL
                    ORDER BY p.start
                    LIMIT ${limit}
                ), bounds AS MATERIALIZED (
                    SELECT COUNT(*) AS hit_count, MAX(start_at) AS latest_start
                    FROM first_hits
                ), hits AS (
                    SELECT * FROM first_hits
                    WHERE ${limit} < 0 OR (SELECT hit_count FROM bounds) < ${limit}
                    UNION ALL
                    SELECT p.*, ${startTime} AS start_at
                    FROM epg_programs p
                    WHERE ${limit} > 0 AND (SELECT hit_count FROM bounds) = ${limit}
                      AND p.start <= COALESCE(
                          (SELECT strftime('%Y-%m-%dT%H:%M:%fZ', latest_start + ${EPG_TIMESTAMP_SLACK_DAYS}) FROM bounds),
                          (SELECT MAX(start) FROM epg_programs)
                      )
                      AND (
                          (SELECT latest_start FROM bounds) IS NULL
                          OR p.start <= (SELECT ${epgSlotUtc(sql`latest_start`)} FROM bounds)
                          OR NOT ${epgHasCanonicalTimestampShape(sql`p.start`)}
                      )
                      AND (${matches})
                )
                SELECT
                    hits.channel_id,
                    ${epgSlotUtc(sql`hits.start_at`)} AS start,
                    COALESCE(${epgSlotUtc(epgSlotInstant(sql`hits.stop`))}, hits.stop) AS stop,
                    hits.title, hits.description, hits.category, hits.icon_url,
                    hits.rating, hits.episode_num,
                    COALESCE(snapshot.display_name, c.display_name) AS channel_name
                FROM hits
                LEFT JOIN epg_channels c ON hits.channel_id = c.id
                LEFT JOIN epg_channel_sources snapshot
                    ON hits.channel_id = snapshot.channel_id
                    AND hits.source_url = snapshot.source_url
                ORDER BY hits.start_at NULLS LAST, hits.start, hits.id
                LIMIT ${limit}
            `)) as EpgSearchRow[];

            return results.map(toSearchProgram);
        } catch (error) {
            console.error(loggerLabel, 'Error searching EPG programs:', error);
            throw error;
        }
    }
);
