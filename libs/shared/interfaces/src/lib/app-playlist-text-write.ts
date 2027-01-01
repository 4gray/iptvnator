import type { Playlist } from './playlist.interface';

/**
 * A playlist save handed over as JSON text, so that its channels cross the
 * context and process boundaries as one string instead of as objects.
 *
 * A playlist with 100,000 channels is copied object by object three times
 * on its way from the page to the database worker (page to preload, the
 * window to main, main to the worker), and those copies were most of what
 * a save cost. The same playlist as text crosses in tens of milliseconds
 * and is parsed once, in the worker.
 */
export interface AppPlaylistTextWrite {
    /** The playlist's id, where traces and benchmarks read it. */
    _id: string;
    /** The whole playlist as JSON text. */
    document: string;
    /**
     * How many channels the page counted in the playlist. The worker checks
     * its parse against it.
     */
    channels: number;
}

/** What a save answers; `textRejected` asks for the playlist as an object. */
export interface AppPlaylistWriteResult {
    success: boolean;
    textRejected?: true;
}

/** The worker's answer to a text save it cannot use. */
export const APP_PLAYLIST_TEXT_WRITE_REJECTED: AppPlaylistWriteResult =
    Object.freeze({ success: false, textRejected: true as const });

type ObjectWrite = (
    playlist: Playlist,
    operationId?: string
) => Promise<AppPlaylistWriteResult>;

/** The save as the preload offers it while `textPlaylistWriteEnabled` is set. */
interface TextWriteBridge {
    dbUpsertAppPlaylist: (
        playlist: Playlist | AppPlaylistTextWrite,
        operationId?: string
    ) => Promise<AppPlaylistWriteResult>;
}

/** The part of the Electron bridge a playlist save needs. */
export interface AppPlaylistWriteBridge {
    /** Set by the preload when a save may be handed over as text. */
    textPlaylistWriteEnabled?: boolean;
    dbUpsertAppPlaylist: ObjectWrite;
}

function channelCount(playlist: unknown): number {
    const items = (playlist as { playlist?: { items?: unknown } } | null)
        ?.playlist?.items;
    return Array.isArray(items) ? items.length : 0;
}

/**
 * `playlist` as a text save, or `null` when it has to cross as an object:
 * it has no `_id` of its own or JSON cannot hold it.
 */
export function toAppPlaylistTextWrite(
    playlist: Playlist
): AppPlaylistTextWrite | null {
    const id: unknown = playlist?._id;
    if (typeof id !== 'string' || id.length === 0) {
        return null;
    }
    let document: unknown;
    try {
        document = JSON.stringify(playlist);
    } catch {
        return null;
    }
    return typeof document === 'string'
        ? { _id: id, document, channels: channelCount(playlist) }
        : null;
}

/** Whether a save's payload is a text save and not a playlist. */
export function isAppPlaylistTextWrite(
    value: unknown
): value is AppPlaylistTextWrite {
    if (typeof value !== 'object' || value === null) {
        return false;
    }
    const write = value as Partial<AppPlaylistTextWrite>;
    return (
        typeof write._id === 'string' &&
        typeof write.document === 'string' &&
        typeof write.channels === 'number' &&
        Object.keys(value).length === 3
    );
}

/**
 * The playlist a text save holds, or `null` when the text is not the
 * playlist its envelope describes.
 */
export function parseAppPlaylistTextWrite(
    write: AppPlaylistTextWrite
): Record<string, unknown> | null {
    let playlist: unknown;
    try {
        playlist = JSON.parse(write.document);
    } catch {
        return null;
    }
    if (
        typeof playlist !== 'object' ||
        playlist === null ||
        Array.isArray(playlist)
    ) {
        return null;
    }
    const record = playlist as Record<string, unknown>;
    return record['_id'] === write._id &&
        channelCount(record) === write.channels
        ? record
        : null;
}

function send(
    bridge: AppPlaylistWriteBridge,
    value: Playlist | AppPlaylistTextWrite,
    operationId?: string
): Promise<AppPlaylistWriteResult> {
    const target = bridge as unknown as TextWriteBridge;
    return operationId === undefined
        ? target.dbUpsertAppPlaylist(value)
        : target.dbUpsertAppPlaylist(value, operationId);
}

/**
 * `bridge.dbUpsertAppPlaylist`, with the playlist handed over as text where
 * the bridge offers it. What is stored is the same either way.
 */
export async function writeAppPlaylist(
    bridge: AppPlaylistWriteBridge,
    playlist: Playlist,
    operationId?: string
): Promise<AppPlaylistWriteResult> {
    const text =
        bridge.textPlaylistWriteEnabled === true
            ? toAppPlaylistTextWrite(playlist)
            : null;
    if (text) {
        // One bridge method and one worker operation for both forms, so
        // traces and benchmarks keep seeing a single playlist save.
        const answer = await send(bridge, text, operationId);
        if (answer?.textRejected !== true) {
            return answer;
        }
    }
    return send(bridge, playlist, operationId);
}
