export interface RawCategory {
    id: string;
    title: string;
    alias: string;
    /** Ministra adult-genre flag ('1' = censored). */
    censored?: string;
}

/**
 * The two flags that tell a client whether the row needs `create_link`. Real
 * portals send them on every ITV/radio row as `'0'`/`'1'` strings; a client
 * that honours them plays the static `cmd` when both are `'0'`.
 */
interface RawTemporaryLinkFlags {
    use_http_tmp_link: '0' | '1';
    use_load_balancing: '0' | '1';
}

export interface RawChannel extends RawTemporaryLinkFlags {
    id: string;
    name: string;
    o_name: string;
    cmd: string;
    logo: string;
    category_id: string;
    tv_genre_id: string;
    xmltv_id: string;
}

export interface RawRadioStation extends RawTemporaryLinkFlags {
    id: string;
    name: string;
    o_name: string;
    cmd: string;
    logo: string;
    category_id: string;
    tv_genre_id: string;
    number: string;
    radio: true;
}

export interface RawVodItem {
    added?: string;
    id: string;
    name: string;
    o_name: string;
    title: string;
    cmd: string;
    screenshot_uri: string;
    cover: string;
    backdrop_path?: string[];
    description: string;
    actors: string;
    director: string;
    year: string;
    genre: string;
    genres_str: string;
    rating_imdb: string;
    rating_kinopoisk: string;
    category_id: string;
    is_series: 0 | 1 | '1';
    has_files: number;
    /** vclub-style embedded episode numbers, or a scalar series marker. */
    series?: string[] | number;
}

export interface RawSeriesItem {
    added?: string;
    id: string;
    name: string;
    o_name: string;
    title: string;
    cmd: string;
    screenshot_uri: string;
    cover: string;
    backdrop_path?: string[];
    description: string;
    actors: string;
    director: string;
    year: string;
    genres_str: string;
    rating_imdb: string;
    rating_kinopoisk: string;
    category_id: string;
    is_series: 0;
    has_files: 0;
}

export interface RawSeason {
    id: string;
    name: string;
    cmd: string;
    description: string;
    director: string;
    actors: string;
    year: string;
    genres_str: string;
    age: string;
    rating_imdb: string;
    rating_kinopoisk: string;
    screenshot_uri: string;
    added: string;
    series: string[];
}

export interface RawEpgProgram {
    id: string;
    name: string;
    start: string;
    stop: string;
    start_timestamp: number;
    stop_timestamp: number;
    descr: string;
    category: string;
}

export interface GeneratedPortalData {
    itvCategories: RawCategory[];
    vodCategories: RawCategory[];
    seriesCategories: RawCategory[];
    radioCategories: RawCategory[];
    channels: Map<string, RawChannel[]>; // categoryId -> channels
    radio: Map<string, RawRadioStation[]>; // categoryId -> radio stations
    vod: Map<string, RawVodItem[]>; // categoryId -> items
    /** Preserves the provider-neutral fixture order for the "*" VOD listing. */
    vodOrder?: RawVodItem[];
    seriesOrder?: RawSeriesItem[];
    series: Map<string, RawSeriesItem[]>; // categoryId -> items
    seasons: Map<string, RawSeason[]>; // seriesItemId -> seasons
    epg: Map<string, RawEpgProgram[]>; // channelId -> programs
}
