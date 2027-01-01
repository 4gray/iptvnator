import { eq, getTableColumns, sql, type SQL } from 'drizzle-orm';
import {
    playlistConflictUpdate,
    playlistDocumentMeta,
    playlistPayloads,
    storesPayloadExternally,
    type PlaylistConflictUpdate,
} from '@iptvnator/shared/database';
import * as schema from '@iptvnator/shared/database/schema';
import type { AppDatabase } from '../database.types';
import { signalM3uSearchIndexWork } from './m3u-search-index-signal';

const { playlists } = schema;

type PlaylistTransaction = Parameters<
    Parameters<AppDatabase['transaction']>[0]
>[0];

/**
 * A playlist's document wherever it is stored: M3U documents live in
 * `playlist_payloads` (see playlist-payloads-table.ts in the shared
 * database library), every other document and any M3U one not moved yet
 * in the `playlists.payload` column. The column comes first: an M3U row
 * holds a document only until the next successful move, and then it is
 * newer than the copy in the table (an older release wrote it). Only valid
 * in a query that joins `playlist_payloads`, as `selectPlaylistRows` does.
 */
export const storedPlaylistPayload = sql<
    string | null
>`COALESCE(${playlists.payload}, ${playlistPayloads.payload})`;

/**
 * Whole playlist rows with `payload` resolved from either store and the
 * row's `playlist_document_meta`, which `parseAppPlaylist` takes as its
 * second argument. Those fields describe the document in
 * `playlist_payloads`: a document in the column is newer and stands alone.
 * `extra` adds expressions over the same joins to every row.
 */
export function selectPlaylistRows<
    TExtra extends Record<string, SQL<unknown>> = Record<never, never>,
>(db: AppDatabase | PlaylistTransaction, extra: TExtra = {} as TExtra) {
    return db
        .select({
            ...getTableColumns(playlists),
            payload: storedPlaylistPayload,
            documentMeta: sql<
                string | null
            >`CASE WHEN ${playlists.payload} IS NULL THEN ${playlistDocumentMeta.meta} END`,
            ...extra,
        })
        .from(playlists)
        .leftJoin(
            playlistPayloads,
            eq(playlistPayloads.playlistId, playlists.id)
        )
        .leftJoin(
            playlistDocumentMeta,
            eq(playlistDocumentMeta.playlistId, playlists.id)
        );
}

/**
 * Inserts or updates one playlist row inside the caller's transaction and
 * puts its document in the store its type uses. A row that carries no
 * document leaves the stored one alone.
 */
export function writePlaylistRow(
    tx: PlaylistTransaction,
    row: schema.NewPlaylist,
    set: PlaylistConflictUpdate
): void {
    const document = typeof row.payload === 'string' ? row.payload : null;
    const external = document !== null && storesPayloadExternally(row.type);
    tx.insert(playlists)
        .values(external ? { ...row, payload: null } : row)
        .onConflictDoUpdate({
            target: playlists.id,
            set: external ? { ...set, payload: null } : set,
        })
        .run();
    if (document !== null) {
        // The document written here is whole and current again.
        tx.delete(playlistDocumentMeta)
            .where(eq(playlistDocumentMeta.playlistId, row.id))
            .run();
    }
    if (external) {
        signalM3uSearchIndexWork();
        tx.insert(playlistPayloads)
            .values({ playlistId: row.id, payload: document })
            .onConflictDoUpdate({
                target: playlistPayloads.playlistId,
                set: { payload: document },
            })
            .run();
    } else if (document !== null) {
        // The row now holds the document; an older copy must not shadow it.
        tx.delete(playlistPayloads)
            .where(eq(playlistPayloads.playlistId, row.id))
            .run();
    }
}

/** A whole-document upsert (see `playlistConflictUpdate`). */
export function upsertPlaylistDocument(
    tx: PlaylistTransaction,
    row: schema.NewPlaylist,
    playlist: Record<string, unknown>
): void {
    writePlaylistRow(tx, row, playlistConflictUpdate(row, playlist));
}
