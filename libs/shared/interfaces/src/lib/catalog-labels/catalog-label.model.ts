/** Picture formats, best first. */
export type CatalogQuality = '4K' | 'FHD' | 'HD' | 'SD';

/** What a title and its category say about one catalog row. */
export interface CatalogLabels {
    /**
     * Spoken language: an ISO 639-1 code or one of the group names of
     * `catalog-label-vocabulary.ts`. Null when neither text names one.
     */
    readonly language: string | null;
    /** Language of the subtitles, for a copy with another or unknown sound. */
    readonly subtitles: string | null;
    readonly quality: CatalogQuality | null;
    /** The title without the labels above; unread labels stay in it. */
    readonly title: string;
    /** The year a bracket at the end of the title stated. */
    readonly year: number | null;
}
