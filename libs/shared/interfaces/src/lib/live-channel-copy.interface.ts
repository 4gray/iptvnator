/**
 * Backup stream lab: the same live channel found in the user's other Xtream
 * sources (`DB_FIND_LIVE_CHANNEL_COPIES`).
 */

/**
 * `reliable`: the same guide id, or the same cleaned name with the same
 * language mark. `similar`: the name agrees but the language marks do not,
 * so it is offered by hand only.
 */
type LiveChannelCopyMatch = 'reliable' | 'similar';

/** The channel whose copies are asked for. */
export interface LiveChannelCopiesRequest {
    playlistId: string;
    xtreamId: number;
}

export interface LiveChannelCopy {
    playlistId: string;
    playlistName: string;
    xtreamId: number;
    /** The channel's name in that source, as stored. */
    title: string;
    match: LiveChannelCopyMatch;
    /** Picture format the name states ("FHD"), when it states one. */
    quality: string | null;
    /** The source shares its server with the channel's own source. */
    sameServer: boolean;
}
