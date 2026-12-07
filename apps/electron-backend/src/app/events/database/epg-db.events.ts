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
    EPG_LEGACY_START_INDEX,
    epgLegacyStartPredicate,
} from '@iptvnator/shared/database';
import type { ElectronBridgeEpgSearchProgram } from '@iptvnator/shared/interfaces';
import { getDatabase } from '../../database/connection';
import { EPG_TIMESTAMP_SLACK_DAYS } from '../epg-guide-window.util';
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
            const startTime = epgSlotInstant(sql`p.start`);
            const legacyStart = sql.raw(epgLegacyStartPredicate('p.start'));
            // The first valid hits bound the latest possible result. Keep the
            // hits and resume the ordered scan at the last (start, id). The
            // legacy index covers offsets and compact dates. For a fractional
            // cutoff, include the bare UTC spelling of that second as well.
            const results = (await db.all(sql`
                WITH first_hits AS MATERIALIZED (
                    SELECT p.*, ${startTime} AS start_at
                    FROM epg_programs p
                    WHERE (CASE WHEN ${matches} THEN ${startTime} END) IS NOT NULL
                    ORDER BY p.start, p.id
                    LIMIT ${limit}
                ), split AS MATERIALIZED (
                    SELECT start, id FROM first_hits ORDER BY start DESC, id DESC LIMIT 1
                ), bounds AS MATERIALIZED (
                    SELECT CASE WHEN strftime('%f', MAX(start_at)) LIKE '%.000'
                            THEN ${epgSlotUtc(sql`MAX(start_at)`)}
                            ELSE strftime('%Y-%m-%dT%H:%M:%SZ', MAX(start_at))
                        END AS utc_limit,
                        ${epgSlotUtc(sql`MAX(start_at) + ${EPG_TIMESTAMP_SLACK_DAYS}`)} AS iso_limit,
                        strftime('%Y%m%d%H%M%S', MAX(start_at) + ${EPG_TIMESTAMP_SLACK_DAYS}) AS compact_limit
                    FROM first_hits
                    HAVING ${limit} > 0 AND COUNT(*) = ${limit}
                ), ranges AS MATERIALIZED (
                    SELECT split.start AS lower, COALESCE(iso_limit, char(1114111)) AS upper
                    FROM bounds CROSS JOIN split
                    WHERE iso_limit IS NULL OR split.start <= iso_limit
                    UNION ALL
                    SELECT MAX(split.start, substr(compact_limit, 1, 4) || '0'), compact_limit || '~'
                    FROM bounds CROSS JOIN split
                    WHERE split.start <= compact_limit || '~'
                ), hits AS (
                    SELECT * FROM first_hits
                    UNION ALL
                    SELECT p.*, ${startTime} AS start_at
                    FROM bounds CROSS JOIN split CROSS JOIN epg_programs p
                    WHERE p.start BETWEEN split.start AND bounds.utc_limit
                      AND (p.start, p.id) > (split.start, split.id)
                      AND NOT (${legacyStart})
                      AND (${matches})
                    UNION ALL
                    SELECT p.*, ${startTime} AS start_at
                    FROM ranges CROSS JOIN split
                    CROSS JOIN epg_programs p INDEXED BY ${sql.raw(EPG_LEGACY_START_INDEX)}
                    WHERE p.start BETWEEN ranges.lower AND ranges.upper
                      AND (p.start, p.id) > (split.start, split.id)
                      AND ${legacyStart}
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
