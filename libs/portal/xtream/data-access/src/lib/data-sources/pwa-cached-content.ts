/** Provider catalog shape retained by the session cache before collection mapping. */
export interface XtreamCachedContentItem {
    readonly added?: string;
    readonly backdrop_url?: string | null;
    readonly category_id?: string | number;
    readonly cover?: string;
    readonly cover_big?: string;
    readonly id?: number | string;
    readonly last_modified?: string;
    readonly movie_image?: string;
    readonly name?: string;
    readonly poster?: string;
    readonly poster_url?: string;
    readonly rating?: string | number;
    readonly release_year?: string | number | null;
    readonly catalog_release_year?: number | null;
    readonly releaseDate?: string;
    readonly releasedate?: string;
    readonly series_id?: number;
    readonly stream_display_name?: string;
    readonly stream_id?: number;
    readonly stream_icon?: string;
    readonly title?: string;
    readonly tmdb?: string | number | null;
    readonly tmdb_id?: string | number | null;
    readonly type?: string;
    readonly viewed_at?: string;
    readonly xtream_id?: number | string;
    readonly year?: string | number;
}

export function cachedContentIdentity(
    item: XtreamCachedContentItem,
    type: 'live' | 'movie' | 'series'
): number {
    const preferredId =
        item.xtream_id ??
        (type === 'series' ? item.series_id : item.stream_id) ??
        item.stream_id ??
        item.series_id ??
        item.id;
    const numericId = Number(preferredId);
    return Number.isFinite(numericId) && numericId > 0 ? numericId : -1;
}
