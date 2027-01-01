import type BetterSqlite3 from 'better-sqlite3';
import { M3U_SEARCH_INDEX_STATE } from '@iptvnator/shared/database';
import { normalizeSearchMatchText } from './content-search.util';
import { M3U_PLAYLIST_TYPES } from './m3u-global-search';
import {
    asStringArray,
    type IndexedM3uChannel,
    getM3uPayloadChannels,
    parseM3uPlaylistPayload,
} from './m3u-search-channels';

/**
 * Builds the M3U channel index (`m3u-search-index-table.ts` in the shared
 * database library) one short transaction at a time. Each `step()` either
 * removes a slice of a stale range, starts a playlist (which parses its
 * document once) or writes one batch of its channels; the caller yields to
 * the worker's requests between steps.
 *
 * A playlist's row is `Building` from before its document is read until
 * its last batch. A write of the document in between flips the row to
 * `Stale` through the triggers, the next batch sees that and gives up, and
 * the range is removed and built again.
 */
const M3U_SEARCH_INDEX_BATCH_SIZE = 5_000;

export type M3uSearchIndexStep = 'pending' | 'idle';

interface CurrentBuild {
    readonly playlistId: string;
    readonly channels: readonly IndexedM3uChannel[];
    readonly hidden: string;
    offset: number;
    nextRowid: number;
}

const { Building, Ready, Stale } = M3U_SEARCH_INDEX_STATE;
const TYPES = M3U_PLAYLIST_TYPES.map((type) => `'${type}'`).join(', ');

/** Older derived indices contain only trimmed group titles, not exact IDs.
 * The hidden_groups column already accepts an object; this is a version
 * witness for the derived representation, not a user preference mutation. */
export const M3U_EXACT_GROUP_IDENTITY_READY = `COALESCE(
    CASE WHEN json_valid(i.hidden_groups) THEN
        json_extract(i.hidden_groups, '$.exactGroupIdentity') END, 0) = 1`;

export class M3uSearchIndexBuilder {
    private current: CurrentBuild | null = null;

    constructor(private readonly batchSize = M3U_SEARCH_INDEX_BATCH_SIZE) {}

    step(sqlite: BetterSqlite3.Database): M3uSearchIndexStep {
        if (this.current) {
            this.writeBatch(sqlite, this.current);
            return 'pending';
        }
        return this.removeStaleSlice(sqlite) || this.start(sqlite)
            ? 'pending'
            : 'idle';
    }

    /** Rows left by a rewritten document, a removed playlist or a crash. */
    private removeStaleSlice(sqlite: BetterSqlite3.Database): boolean {
        const row = sqlite
            .prepare(
                `SELECT playlist_id AS id, first_rowid AS first, last_rowid AS last
                 FROM m3u_search_index i WHERE state != ${Ready} OR NOT (${M3U_EXACT_GROUP_IDENTITY_READY}) LIMIT 1`
            )
            .get() as { id: string; first: number; last: number } | undefined;
        if (!row) {
            return false;
        }
        sqlite.transaction(() => {
            if (row.first > row.last) {
                sqlite
                    .prepare(
                        `DELETE FROM m3u_search_index
                         WHERE playlist_id = ?`
                    )
                    .run(row.id);
                return;
            }
            const end = Math.min(row.first + this.batchSize - 1, row.last);
            sqlite
                .prepare(
                    'DELETE FROM m3u_search_fts WHERE rowid BETWEEN ? AND ?'
                )
                .run(row.first, end);
            sqlite
                .prepare(
                    `UPDATE m3u_search_index SET first_rowid = ?, state = ${Stale}
                     WHERE playlist_id = ?`
                )
                .run(end + 1, row.id);
        })();
        return true;
    }

    /** Claims the next playlist without an index row and reads it. */
    private start(sqlite: BetterSqlite3.Database): boolean {
        const claimed = sqlite.transaction(() => {
            const next = sqlite
                .prepare(
                    `SELECT pl.id FROM playlists pl
                     JOIN playlist_payloads pp ON pp.playlist_id = pl.id
                     WHERE pl.type IN (${TYPES}) AND pl.payload IS NULL
                       AND NOT EXISTS (SELECT 1 FROM m3u_search_index i
                                       WHERE i.playlist_id = pl.id)
                     LIMIT 1`
                )
                .get() as { id: string } | undefined;
            if (!next) {
                return null;
            }
            const { first } = sqlite
                .prepare(
                    `SELECT COALESCE(MAX(last_rowid), 0) + 1 AS first
                     FROM m3u_search_index`
                )
                .get() as { first: number };
            sqlite
                .prepare(
                    `INSERT INTO m3u_search_index
                        (playlist_id, first_rowid, last_rowid, state)
                     VALUES (?, ?, ?, ${Building})`
                )
                .run(next.id, first, first - 1);
            const stored = sqlite
                .prepare(
                    'SELECT payload FROM playlist_payloads WHERE playlist_id = ?'
                )
                .get(next.id) as { payload: string | null } | undefined;
            return { id: next.id, first, payload: stored?.payload ?? null };
        })();
        if (!claimed) {
            return false;
        }
        const document = parseM3uPlaylistPayload(claimed.payload);
        this.current = {
            playlistId: claimed.id,
            channels: document ? getM3uPayloadChannels(document) : [],
            hidden: JSON.stringify({
                hiddenGroupTitles: asStringArray(document?.hiddenGroupTitles),
                channelVisibility: document?.channelVisibility,
                exactGroupIdentity: 1,
            }),
            offset: 0,
            nextRowid: claimed.first,
        };
        return true;
    }

    private writeBatch(
        sqlite: BetterSqlite3.Database,
        build: CurrentBuild
    ): void {
        const batch = build.channels.slice(
            build.offset,
            build.offset + this.batchSize
        );
        const last = build.offset + batch.length >= build.channels.length;
        const lastRowid = build.nextRowid + batch.length - 1;
        const written = sqlite.transaction(() => {
            const claimed = sqlite
                .prepare(
                    `UPDATE m3u_search_index
                     SET last_rowid = ?, hidden_groups = ?, state = ?
                     WHERE playlist_id = ? AND state = ${Building}`
                )
                .run(
                    lastRowid,
                    build.hidden,
                    last ? Ready : Building,
                    build.playlistId
                );
            if (claimed.changes === 0) {
                // The document changed under the build: the row is stale.
                return false;
            }
            const insert = sqlite.prepare(
                `INSERT INTO m3u_search_fts
                    (rowid, name, tvg_name, group_title, channel)
                 VALUES (?, ?, ?, ?, ?)`
            );
            batch.forEach((channel, index) => {
                insert.run(
                    build.nextRowid + index,
                    normalizeSearchMatchText(channel.name),
                    normalizeSearchMatchText(channel.tvg.name),
                    normalizeSearchMatchText(channel.group.title),
                    JSON.stringify(channel)
                );
            });
            return true;
        })();
        build.offset += batch.length;
        build.nextRowid = lastRowid + 1;
        if (!written || last) {
            this.current = null;
        }
    }
}
