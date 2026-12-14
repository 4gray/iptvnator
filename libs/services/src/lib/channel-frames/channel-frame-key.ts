/**
 * Identity of a live channel for its captured frame: the source it belongs
 * to plus its display name. M3U channel ids are regenerated on every
 * playlist refresh and the dashboard's M3U items carry the stream URL or a
 * favourite id instead, but the player, the history and the favourites all
 * show the same name, so the name is the one key every side can rebuild.
 */
export function channelFrameKey(
    playlistId: string | null | undefined,
    title: string | null | undefined
): string | null {
    const source = playlistId?.trim();
    const name = title?.trim().replace(/\s+/g, ' ').toLocaleLowerCase();
    return source && name ? `${source}::${name}` : null;
}
