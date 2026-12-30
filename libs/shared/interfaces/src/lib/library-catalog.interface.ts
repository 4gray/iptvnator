import type { StalkerCatalogType } from './stalker-catalog.interface';

/**
 * Contract of the Library lab: one catalog over every saved Xtream source
 * and every finished local copy of a Stalker one, one card per title. The database worker answers these from the derived
 * `library_items` index (see `library-index.schema.ts` in the Electron
 * backend); the index can be dropped and rebuilt at any time.
 */
export type LibraryKind = 'movie' | 'series';
export type LibrarySort = 'new' | 'title' | 'year' | 'rating';
export type LibraryQuality = '4K' | 'FHD' | 'HD' | 'SD';

/** Filter value for copies that name no language. */
export const LIBRARY_LANGUAGE_NOT_STATED = 'none';

export interface LibraryFilter {
    readonly kind: LibraryKind;
    /** Search text: every word has to be in the title of one copy. */
    readonly text?: string;
    /** Language codes or `LIBRARY_LANGUAGE_NOT_STATED`; empty for all. */
    readonly languages?: readonly string[];
    readonly quality?: LibraryQuality | null;
    /** A key of `CATALOG_GENRE_KEYS`. */
    readonly genre?: string | null;
    readonly yearFrom?: number | null;
    readonly yearTo?: number | null;
    /** Sources the viewer took out of the library. */
    readonly excludedPlaylistIds?: readonly string[];
    /** Withheld by the parental lock; the database knows Xtream locks only. */
    readonly lockedStalkerCategories?: readonly {
        readonly playlistId: string;
        readonly type: StalkerCatalogType;
        readonly categoryId: string;
    }[];
}

export interface LibraryCard {
    /** Identity of the title across its copies. */
    readonly key: string;
    readonly kind: LibraryKind;
    readonly title: string;
    readonly year: number | null;
    readonly posterUrl: string | null;
    /** The Stalker source a relative `posterUrl` belongs to. */
    readonly posterPlaylistId?: string;
    readonly rating: number | null;
    /** Languages of the copies inside the filter, most copies first. */
    readonly languages: readonly string[];
    readonly quality: LibraryQuality | null;
    readonly copies: number;
    readonly sources: number;
    /** The copy that placed the card; the opener may pick another. */
    readonly playlistId: string;
    readonly xtreamId: number;
}

export interface LibraryPage {
    readonly items: readonly LibraryCard[];
    /** Null after the last page. */
    readonly cursor: string | null;
}

export interface LibraryFacetCount {
    readonly key: string;
    readonly count: number;
}

/** Title counts of the scope (kind, sources), without the other filters. */
export interface LibraryFacets {
    readonly total: number;
    readonly copies: number;
    readonly languages: readonly LibraryFacetCount[];
    readonly notStated: number;
    readonly qualities: readonly LibraryFacetCount[];
    readonly genres: readonly LibraryFacetCount[];
}

export interface LibraryCopy {
    readonly playlistId: string;
    readonly playlistName: string;
    readonly xtreamId: number;
    /** The provider's category id, as the title's route needs it. */
    readonly categoryId: number;
    /** The title as the provider wrote it. */
    readonly rawTitle: string;
    readonly language: string | null;
    readonly subtitles: string | null;
    readonly quality: LibraryQuality | null;
    /** Set for a copy in a Stalker source, whose numeric ids above are 0. */
    readonly stalker?: {
        readonly section: StalkerCatalogType;
        readonly providerId: string;
        readonly categoryId: string | null;
    };
}

export interface LibrarySyncStatus {
    /** False while a source still has to be read. */
    readonly done: boolean;
    /** False during the first build: there is nothing to read yet. */
    readonly ready: boolean;
    /** Pass back on the next step. */
    readonly cursor: number;
    readonly sources: number;
    readonly checkedSources: number;
    /** Stalker sources with a finished local copy. */
    readonly stalkerPlaylistIds: readonly string[];
    /** Changes with the hidden and locked categories; empty until done. */
    readonly visibility: string;
    readonly items: number;
}

export type LibraryRequest =
    | { readonly action: 'sync'; readonly cursor?: number }
    | {
          readonly action: 'page';
          readonly filter: LibraryFilter;
          readonly sort: LibrarySort;
          readonly limit: number;
          readonly cursor?: string | null;
      }
    | { readonly action: 'count'; readonly filter: LibraryFilter }
    | { readonly action: 'facets'; readonly filter: LibraryFilter }
    | {
          readonly action: 'copies';
          readonly key: string;
          readonly filter: LibraryFilter;
      }
    | { readonly action: 'drop' };

/**
 * Query parameter of a detail page opened from the Library page: the shell
 * leaves out the source's categories and sections, and Back leads to the
 * Library.
 */
export const LIBRARY_ORIGIN_PARAMS = { from: 'library' } as const;

/** A Stalker detail has no route of its own: `item` says one is open. */
export function libraryStalkerParams(item: {
    readonly id?: unknown;
    readonly stream_id?: unknown;
}) {
    return {
        ...LIBRARY_ORIGIN_PARAMS,
        item: String(item.id ?? item.stream_id ?? ''),
    };
}

export function isLibraryOrigin(from: string | null | undefined): boolean {
    return from === LIBRARY_ORIGIN_PARAMS.from;
}

/** The same for a router URL, whatever its other parts. */
export function isLibraryOriginUrl(url: string): boolean {
    const query = url.split('#')[0].split('?')[1];
    return isLibraryOrigin(new URLSearchParams(query).get('from'));
}
