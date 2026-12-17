/**
 * Online subtitle lookup (OpenSubtitles). The renderer only ever sends a
 * search query and, later, the opaque `id` of a result it received: the
 * main process keeps the download links itself, so the renderer cannot make
 * it fetch an arbitrary URL.
 */
export interface OnlineSubtitleSearchRequest {
    /** Free-text title, e.g. `Big Buck Bunny`. */
    query: string;
    /** ISO 639-2/B code OpenSubtitles uses, e.g. `eng`, `tur`, `ger`. */
    language: string;
    /** Release year, used only for ranking. */
    year?: number | null;
    /** Measured frame rate of the playing video, used only for ranking. */
    fps?: number | null;
}

export interface OnlineSubtitleResult {
    /** Opaque handle for {@link OnlineSubtitleDownloadRequest}. */
    id: string;
    movieName: string;
    movieYear: number | null;
    /** `movie`, `episode`, … as OpenSubtitles reports it. */
    kind: string;
    /** Release/file name the subtitle was made for. */
    releaseName: string;
    language: string;
    fps: number | null;
    downloads: number;
    format: string;
    hearingImpaired: boolean;
}

export interface OnlineSubtitleDownloadRequest {
    id: string;
}

/** Absolute path of the downloaded, UTF-8 subtitle file. */
export interface OnlineSubtitleDownloadResult {
    filePath: string;
}
