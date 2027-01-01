import { eq, getTableColumns } from 'drizzle-orm';
import {
    EXTERNAL_PAYLOAD_PLAYLIST_TYPES,
    playlistConflictUpdate,
    playlistDocumentMeta,
    playlistPayloads,
    withoutPlaylistItems,
} from '@iptvnator/shared/database';
import {
    buildPlaylistRow,
    parseAppPlaylist,
} from '@iptvnator/shared/database/app-playlist';
import * as schema from '@iptvnator/shared/database/schema';
import type { AppDatabase } from '../database.types';

/**
 * Settings, favorites and history changes of an M3U playlist without its
 * channels crossing the process boundary or being written again.
 *
 * `getM3uDocumentMeta` returns the playlist document with `playlist.items`
 * left out; the renderer changes it with the logic it already has and
 * hands it to `saveM3uDocumentMeta`, which updates the row's columns and
 * the playlist's `playlist_document_meta` row (see
 * playlist-document-meta-table.ts). Both answer `null` for a playlist they
 * do not cover, and the caller then uses the whole-document operations.
 */

const { playlists } = schema;

function isExternalM3u(type: string | null | undefined): boolean {
    return (EXTERNAL_PAYLOAD_PLAYLIST_TYPES as readonly string[]).includes(
        type ?? ''
    );
}

/** Covered: an M3U row whose document is in `playlist_payloads`. */
function readCoveredRow(db: AppDatabase, playlistId: string) {
    const row = db
        .select({
            ...getTableColumns(playlists),
            documentMeta: playlistDocumentMeta.meta,
        })
        .from(playlists)
        .leftJoin(
            playlistDocumentMeta,
            eq(playlistDocumentMeta.playlistId, playlists.id)
        )
        .where(eq(playlists.id, playlistId))
        .limit(1)
        .get();
    return row && isExternalM3u(row.type) && row.payload === null ? row : null;
}

export function getM3uDocumentMeta(
    db: AppDatabase,
    playlistId: string
): Record<string, unknown> | null {
    const row = readCoveredRow(db, playlistId);
    if (!row) {
        return null;
    }
    if (row.documentMeta !== null) {
        return withoutPlaylistItems(parseAppPlaylist(row, row.documentMeta));
    }
    // No change has gone through here since the document was last written
    // whole: read it once. The save that follows stores its fields.
    const stored = db
        .select({ payload: playlistPayloads.payload })
        .from(playlistPayloads)
        .where(eq(playlistPayloads.playlistId, playlistId))
        .limit(1)
        .get();
    return withoutPlaylistItems(
        parseAppPlaylist({ ...row, payload: stored?.payload ?? null })
    );
}

export function saveM3uDocumentMeta(
    db: AppDatabase,
    playlist: Record<string, unknown>
): { success: true } | null {
    const document = withoutPlaylistItems(playlist);
    const row = buildPlaylistRow(document);
    if (!row || !isExternalM3u(row.type) || typeof row.payload !== 'string') {
        return null;
    }
    const meta = row.payload;
    return db.transaction((tx) => {
        // Re-checked inside the write: the playlist may have been deleted,
        // or its document moved back into the row, since it was read.
        if (!readCoveredRow(tx as unknown as AppDatabase, row.id)) {
            return null;
        }
        tx.update(playlists)
            .set({ ...playlistConflictUpdate(row, document), payload: null })
            .where(eq(playlists.id, row.id))
            .run();
        tx.insert(playlistDocumentMeta)
            .values({ playlistId: row.id, meta })
            .onConflictDoUpdate({
                target: playlistDocumentMeta.playlistId,
                set: { meta },
            })
            .run();
        return { success: true as const };
    });
}
