/**
 * The fields of an Xtream catalog item (`get_live_streams`, `get_vod_streams`,
 * `get_series`) that the SQLite import stores. A provider answer carries many
 * more (plot, cast, trailer, …); the renderer drops them before the save so
 * they are not cloned across two process hops for every item.
 *
 * The import's `toXtreamContentValue` must read nothing outside this list;
 * `content-stream-projection.spec.ts` in the Electron backend enforces it.
 */
export const XTREAM_CONTENT_STREAM_FIELDS = [
    'category_id',
    'rating',
    'rating_imdb',
    'last_modified',
    'added',
    'stream_icon',
    'poster',
    'cover',
    'name',
    'title',
    'epg_channel_id',
    'tv_archive',
    'tv_archive_duration',
    'direct_source',
    'series_id',
    'stream_id',
    'genre',
] as const;

export type XtreamContentStreamField =
    (typeof XTREAM_CONTENT_STREAM_FIELDS)[number];

/** A catalog item reduced to the stored fields; absent fields stay absent. */
export function projectXtreamContentStream(
    stream: Record<string, unknown>
): Record<string, unknown> {
    const projected: Record<string, unknown> = {};
    for (const field of XTREAM_CONTENT_STREAM_FIELDS) {
        const value = stream[field];
        if (value !== undefined) projected[field] = value;
    }
    return projected;
}
