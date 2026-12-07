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
import {
    EPG_START_INSTANT_INDEX,
    epgStartInstant,
} from '@iptvnator/shared/database';
import type { ElectronBridgeEpgSearchProgram } from '@iptvnator/shared/interfaces';
import { getDatabase } from '../../database/connection';
import { epgSlotInstant, epgSlotUtc } from '../epg-program-row.util';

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
            const startTime = sql.raw(epgStartInstant('p.start'));
            const results = (await db.all(sql`
                WITH indexed_hits AS MATERIALIZED (
                    SELECT p.*, ${startTime} AS start_at
                    FROM epg_programs p INDEXED BY ${sql.raw(EPG_START_INSTANT_INDEX)}
                    WHERE ${startTime} IS NOT NULL AND (${matches})
                    ORDER BY ${startTime}, p.id
                    LIMIT ${limit}
                ), legacy_hits AS MATERIALIZED (
                    SELECT p.*, xmltv_legacy_epoch(p.start) AS start_at
                    FROM epg_programs p INDEXED BY ${sql.raw(EPG_START_INSTANT_INDEX)}
                    WHERE ${startTime} IS NULL
                      AND (CASE WHEN ${matches} THEN xmltv_legacy_epoch(p.start) END) IS NOT NULL
                    ORDER BY start_at, p.id
                    LIMIT ${limit}
                ), hits AS MATERIALIZED (
                    SELECT * FROM indexed_hits UNION ALL SELECT * FROM legacy_hits
                    ORDER BY start_at, id
                    LIMIT ${limit}
                )
                SELECT
                    hits.channel_id,
                    strftime('%Y-%m-%dT%H:%M:%fZ', hits.start_at, 'unixepoch') AS start,
                    COALESCE(${epgSlotUtc(epgSlotInstant(sql`hits.stop`))}, hits.stop) AS stop,
                    hits.title, hits.description, hits.category, hits.icon_url,
                    hits.rating, hits.episode_num,
                    COALESCE(snapshot.display_name, c.display_name) AS channel_name
                FROM hits
                LEFT JOIN epg_channels c ON hits.channel_id = c.id
                LEFT JOIN epg_channel_sources snapshot
                    ON hits.channel_id = snapshot.channel_id
                    AND hits.source_url = snapshot.source_url
                ORDER BY hits.start_at, hits.id
            `)) as EpgSearchRow[];

            return results.map(toSearchProgram);
        } catch (error) {
            console.error(loggerLabel, 'Error searching EPG programs:', error);
            throw error;
        }
    }
);
