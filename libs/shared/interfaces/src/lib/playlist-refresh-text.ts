import type { Playlist } from './playlist.interface';

/**
 * A refreshed playlist handed over as JSON text, so that its channels cross
 * from the refresh worker to the page as one string instead of being copied
 * object by object at every process and context boundary.
 *
 * It has no `type` field, which marks a cancelled refresh, and the key is
 * `document` because a debug trace reports that key by its length only.
 */
export interface PlaylistRefreshTextResult {
    document: string;
}

/** `playlist` as text, or the playlist itself when JSON cannot hold it. */
export function toPlaylistRefreshText(
    playlist: Playlist
): Playlist | PlaylistRefreshTextResult {
    try {
        return { document: JSON.stringify(playlist) };
    } catch {
        return playlist;
    }
}

/** A refresh result with its text parsed; every other result as it came. */
export function readPlaylistRefreshResult<TResult extends object>(
    result: TResult | PlaylistRefreshTextResult
): TResult | Playlist {
    if (!('document' in result) || typeof result.document !== 'string') {
        return result as TResult;
    }
    try {
        const playlist: unknown = JSON.parse(result.document);
        if (Array.isArray((playlist as Playlist | null)?.playlist?.items)) {
            return playlist as Playlist;
        }
    } catch {
        // Reported below: the parser's own message quotes the text, which
        // can hold a stream address with credentials.
    }
    throw new Error('The refreshed playlist could not be read');
}
