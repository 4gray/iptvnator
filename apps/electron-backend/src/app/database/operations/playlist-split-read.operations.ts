import { eq, sql } from 'drizzle-orm';
import {
    getPlaylistItemCount,
    parseAppPlaylist,
} from '@iptvnator/shared/database/app-playlist';
import * as schema from '@iptvnator/shared/database/schema';
import {
    APP_PLAYLIST_GET_PERFORMANCE_PHASE,
    type AppPlaylistSplitRead,
    type Playlist,
} from '@iptvnator/shared/interfaces';
import type { AppDatabase } from '../database.types';
import {
    selectPlaylistRows,
    storedPlaylistPayload,
} from './playlist-payload.operations';
import type { AppPlaylistGetPhaseCapture } from './playlist.operations';

const CHANNELS_PATH = sql.raw(`'$.playlist.items'`);

/** What {@link documentParts} holds, as JSON text. */
interface DocumentParts {
    /** The number of channels in the stored document. */
    readonly channels: number;
    /** The stored document with its channels replaced by an empty array. */
    readonly document: unknown;
}

/**
 * `DocumentParts` of the stored document, or `NULL` unless the document is
 * valid JSON whose `playlist.items` is an array: only then can the caller
 * take the channels from the document's text. The nested `CASE` keeps the
 * path functions away from text that is not JSON, which they reject.
 *
 * Both parts come from one expression on purpose. SQLite parses the
 * document once for the functions under a single `json_valid`, and once
 * more for each further `json_valid` of the same text: with a guarded
 * column per part the read took half as long again.
 */
const documentParts = sql<
    string | null
>`CASE WHEN json_valid(${storedPlaylistPayload}) THEN CASE WHEN json_type(${storedPlaylistPayload}, ${CHANNELS_PATH}) = 'array' THEN json_object('channels', json_array_length(${storedPlaylistPayload}, ${CHANNELS_PATH}), 'document', json_replace(${storedPlaylistPayload}, ${CHANNELS_PATH}, json('[]'))) END END`;

/**
 * `getAppPlaylist` for a caller in another process (see
 * `AppPlaylistSplitRead`): the playlist is built by the same
 * `parseAppPlaylist` from the document without its channels, and the
 * document's text goes along for the caller to take the channels from.
 * The placeholder array keeps `items` where the document has it, so the
 * joined playlist equals the whole read key for key.
 */
export async function getAppPlaylistSplit(
    db: AppDatabase,
    playlistId: string,
    capturePhase?: AppPlaylistGetPhaseCapture
): Promise<AppPlaylistSplitRead | null> {
    const read = () =>
        selectPlaylistRows(db, { documentParts })
            .where(eq(schema.playlists.id, playlistId))
            .limit(1);
    const rows = capturePhase
        ? await capturePhase.captureAsync(
              APP_PLAYLIST_GET_PERFORMANCE_PHASE.SQLITE_READ,
              read,
              (value) => ({ itemCount: value.length })
          )
        : await read();
    const found = rows[0];
    if (!found) {
        return null;
    }
    const { documentParts: storedParts, ...row } = found;
    const parts =
        storedParts === null
            ? null
            : (JSON.parse(storedParts) as DocumentParts);
    const parse = (): Playlist =>
        parseAppPlaylist(
            parts === null
                ? row
                : { ...row, payload: JSON.stringify(parts.document) },
            row.documentMeta
        ) as unknown as Playlist;
    const playlist = capturePhase
        ? capturePhase.captureSync(
              APP_PLAYLIST_GET_PERFORMANCE_PHASE.DESERIALIZE_PLAYLIST,
              parse,
              (value) => ({
                  itemCount:
                      parts?.channels ??
                      getPlaylistItemCount(
                          value as unknown as Record<string, unknown>
                      ) ??
                      0,
              })
          )
        : parse();

    return parts === null
        ? { playlist, document: null, channels: null }
        : { playlist, document: row.payload, channels: parts.channels };
}
