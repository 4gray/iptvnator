import type { Playlist } from './playlist.interface';

/**
 * A playlist read handed over in two parts, so that its channels cross the
 * process and context boundaries as one string instead of as objects.
 *
 * A playlist with 100,000 channels is copied object by object three times
 * on its way from the database worker to the page (worker to main, main to
 * the window, preload to the page), which took about 2.6 of the 2.8 seconds
 * an open cost. The same document as text crosses in tens of milliseconds
 * and is parsed once, in the page.
 */
export interface AppPlaylistSplitRead {
    /**
     * The playlist as `dbGetAppPlaylist` returns it. While `document` is
     * set, its `playlist.items` is an empty placeholder.
     */
    playlist: Playlist;
    /**
     * The stored document as JSON text: its `playlist.items` are the
     * playlist's channels. `null` when `playlist` is already complete.
     */
    document: string | null;
    /**
     * How many channels `document` holds, as the database counted them;
     * `null` with a `null` document. The join checks its result against it.
     */
    channels: number | null;
}

/** Third argument of `dbGetAppPlaylist` that asks for the two parts. */
export const APP_PLAYLIST_SPLIT_READ = Object.freeze({ split: true as const });

export type AppPlaylistSplitReadOptions = typeof APP_PLAYLIST_SPLIT_READ;

type WholeRead = (
    playlistId: string,
    operationId?: string
) => Promise<Playlist | null>;

/** The part of the Electron bridge a playlist read needs. */
export interface AppPlaylistReadBridge {
    /** Set by the preload when the two-part read may be used. */
    splitPlaylistReadEnabled?: boolean;
    dbGetAppPlaylist: WholeRead;
}

type SplitRead = (
    playlistId: string,
    operationId: string | undefined,
    options: AppPlaylistSplitReadOptions
) => Promise<AppPlaylistSplitRead | null>;

function readWhole(
    bridge: AppPlaylistReadBridge,
    playlistId: string,
    operationId?: string
): Promise<Playlist | null> {
    return operationId === undefined
        ? bridge.dbGetAppPlaylist(playlistId)
        : bridge.dbGetAppPlaylist(playlistId, operationId);
}

/**
 * The playlist of a two-part answer with its channels put back, or `null`
 * when the parts do not fit and the caller has to read the playlist whole.
 */
export function joinAppPlaylistSplitRead(
    answer: AppPlaylistSplitRead
): Playlist | null {
    if (answer.document === null) {
        return answer.playlist;
    }
    const target: unknown = answer.playlist.playlist;
    if (typeof target !== 'object' || target === null) {
        return null;
    }
    let items: unknown;
    try {
        const stored = JSON.parse(answer.document) as {
            playlist?: { items?: unknown };
        };
        items = stored?.playlist?.items;
    } catch {
        return null;
    }
    if (!Array.isArray(items) || items.length !== answer.channels) {
        return null;
    }
    // Assigned in place: the placeholder already holds the key's position.
    (target as { items: unknown }).items = items;
    return answer.playlist;
}

/**
 * `bridge.dbGetAppPlaylist`, through the two-part read where the bridge
 * offers it. The result is the same playlist either way.
 */
export async function readAppPlaylist(
    bridge: AppPlaylistReadBridge,
    playlistId: string,
    operationId?: string
): Promise<Playlist | null> {
    if (bridge.splitPlaylistReadEnabled !== true) {
        return readWhole(bridge, playlistId, operationId);
    }
    // One bridge method and one worker operation for both forms, so traces
    // and benchmarks keep seeing a single playlist read.
    const answer = await (bridge.dbGetAppPlaylist as unknown as SplitRead)(
        playlistId,
        operationId,
        APP_PLAYLIST_SPLIT_READ
    );
    if (!answer) {
        return null;
    }
    return (
        joinAppPlaylistSplitRead(answer) ??
        readWhole(bridge, playlistId, operationId)
    );
}
