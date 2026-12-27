/** Picture formats, best first. */
export const CATALOG_QUALITIES = ['4K', 'FHD', 'HD', 'SD'] as const;
export type CatalogQuality = (typeof CATALOG_QUALITIES)[number];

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

/** Filter value for rows that name no language. */
export const LANGUAGE_NOT_STATED = 'none';

interface CatalogLabelFacet<Key extends string = string> {
    readonly key: Key;
    readonly count: number;
}

/** Counts behind the language and quality chips. */
export interface CatalogLabelFacets {
    /** Languages by count, most first. */
    readonly languages: readonly CatalogLabelFacet[];
    readonly notStated: number;
    /** Qualities the list states, best first. */
    readonly qualities: readonly CatalogLabelFacet<CatalogQuality>[];
}

export interface CatalogLabelFilter {
    /** A language, `LANGUAGE_NOT_STATED`, or null for every row. */
    readonly language: string | null;
    readonly quality: CatalogQuality | null;
}
