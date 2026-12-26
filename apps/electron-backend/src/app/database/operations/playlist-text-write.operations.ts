import {
    APP_PLAYLIST_TEXT_WRITE_REJECTED,
    isAppPlaylistTextWrite,
    parseAppPlaylistTextWrite,
    type AppPlaylistWriteResult,
} from '@iptvnator/shared/interfaces';
import type { AppDatabase } from '../database.types';
import {
    upsertAppPlaylist,
    type AppPlaylistUpsertPhaseCapture,
} from './playlist.operations';

/**
 * A playlist save in either form the renderer sends it: the playlist as an
 * object, or as JSON text (`AppPlaylistTextWrite`). The text is parsed
 * here, once, and written by the same code as an object, so what is stored
 * does not depend on the form. A text that is not the playlist its
 * envelope describes is not written: the answer asks for the object.
 */
export async function upsertAppPlaylistWrite(
    db: AppDatabase,
    payload: unknown,
    capturePhase?: AppPlaylistUpsertPhaseCapture
): Promise<AppPlaylistWriteResult> {
    const playlist = isAppPlaylistTextWrite(payload)
        ? parseAppPlaylistTextWrite(payload)
        : (payload as Record<string, unknown>);
    return playlist
        ? upsertAppPlaylist(db, playlist, capturePhase)
        : APP_PLAYLIST_TEXT_WRITE_REJECTED;
}
