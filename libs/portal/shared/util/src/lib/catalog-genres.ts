/**
 * Provider genre text → a small, fixed set of genres for the catalog genre
 * bar (#2560). Panels send free text in their own language and spelling
 * ("Drama, Crime", "Боевик / Комедия", "Sci-Fi & Fantasy", "Aksiyon"), so
 * each name is matched against known spellings and folded onto one of the
 * TMDB-style keys below. Names that match nothing are ignored by the bar and
 * reported by `summarizeCatalogGenres`, so new spellings can be added.
 *
 * Pure and framework-free: the Xtream store counts and filters with it.
 */

import {
    CATALOG_GENRE_NAMES,
    CATALOG_GENRE_STEMS,
} from './catalog-genre-names';

/** Display order for ties; the bar itself orders by count. */
const CATALOG_GENRE_KEYS = [
    'action',
    'adventure',
    'animation',
    'comedy',
    'crime',
    'documentary',
    'drama',
    'family',
    'fantasy',
    'science_fiction',
    'horror',
    'thriller',
    'mystery',
    'romance',
    'history',
    'war',
    'music',
    'western',
] as const;

export type CatalogGenreKey = (typeof CATALOG_GENRE_KEYS)[number];

export interface CatalogGenreFacet {
    readonly key: CatalogGenreKey;
    readonly count: number;
}

/** A provider's genre text and how many items carry it. */
type CountedGenreText = readonly [text: string, items: number];

export interface CatalogGenreSummary {
    /** Items in the list */
    readonly total: number;
    /** Items whose genre text maps to at least one known genre */
    readonly withGenre: number;
    /** Items that carry any genre text at all */
    readonly withGenreText: number;
    readonly facets: readonly CatalogGenreFacet[];
    /** Most frequent names that matched no genre, most frequent first */
    readonly unmapped: readonly {
        readonly name: string;
        readonly count: number;
    }[];
}

/** Translation key of a genre's label. */
export function catalogGenreLabelKey(key: CatalogGenreKey): string {
    return `PORTALS.GENRES.${key.toUpperCase()}`;
}

// No `for` at import time (side-effect-free libs) and no `.flatMap` (the web
// dev-serve target compiles against a pre-es2019 lib).
const LOOKUP = new Map<string, number>(
    ([] as (readonly [string, number])[]).concat(
        ...CATALOG_GENRE_KEYS.map((key, bit) =>
            CATALOG_GENRE_NAMES[key]
                .split('|')
                .map((name) => [normalizeGenreName(name), 1 << bit] as const)
        )
    )
);

const STEMS = CATALOG_GENRE_STEMS.split('|').map((pair) => {
    const [stem, key] = pair.split(':');
    const bit = CATALOG_GENRE_KEYS.indexOf(key as CatalogGenreKey);
    return [normalizeGenreName(stem), 1 << bit] as const;
});

/** Names joined in one entry: "Action & Adventure", "Боевик / Комедия". */
const SEPARATORS = /\s*(?:[,;/|&+•·]|\s(?:and|und|et|y|e|и|і|ve|i)\s)\s*/u;

/**
 * Lower case, no diacritics, single spaces. Turkish dotted capitals and
 * other combining marks fold away with the NFD decomposition.
 */
function normalizeGenreName(name: string): string {
    return name
        .normalize('NFD')
        .replace(/\p{M}+/gu, '')
        .toLowerCase()
        .replace(/[«»"'`´’()[\]{}.!?*#]/g, ' ')
        .replace(/[\s\-_–—]+/g, ' ')
        .trim();
}

function stemMask(word: string): number {
    // "мелодрама" must win over "драм": keep the longest matching stem
    let best: readonly [string, number] | null = null;
    for (const stem of STEMS) {
        if (
            word.startsWith(stem[0]) &&
            (!best || stem[0].length > best[0].length)
        ) {
            best = stem;
        }
    }
    return best ? best[1] : 0;
}

/**
 * Genres of one name as a bit set (bit N = `CATALOG_GENRE_KEYS[N]`). A whole
 * known name wins ("Science Fiction"); otherwise each word, or pair of words,
 * counts on its own, so descriptive names such as "Disaster Action Thriller"
 * or "Криминальная драма" still place.
 */
function maskForName(name: string): number {
    const normalized = normalizeGenreName(name);
    const exact = LOOKUP.get(normalized);
    if (exact !== undefined) return exact;

    const words = normalized.split(' ').filter(Boolean);
    let mask = 0;
    for (let index = 0; index < words.length; index += 1) {
        const pair = LOOKUP.get(`${words[index]} ${words[index + 1]}`);
        if (pair !== undefined) {
            mask |= pair;
            index += 1;
            continue;
        }
        mask |= LOOKUP.get(words[index]) ?? stemMask(words[index]);
    }
    return mask;
}

/**
 * A catalog repeats a few hundred names in tens of thousands of
 * combinations, so both levels are remembered: a name is normalized once and
 * an entry is split once. Past the caps nothing is forgotten and nothing
 * new is kept; such an entry is worked out again from the name cache.
 */
const MAX_CACHED_NAMES = 20_000;
const MAX_CACHED_TEXTS = 200_000;
const nameMasks = new Map<string, number>();
const textMasks = new Map<string, number>();

function cachedNameMask(name: string): number {
    const cached = nameMasks.get(name);
    if (cached !== undefined) return cached;
    const mask = maskForName(name);
    if (nameMasks.size < MAX_CACHED_NAMES) nameMasks.set(name, mask);
    return mask;
}

function splitGenreText(text: string): string[] {
    return text
        .split(SEPARATORS)
        .map((part) => part.trim())
        .filter((part) => part.length > 0);
}

/** The genres one provider entry names, as a bit set; 0 for none. */
function genreMask(text: string): number {
    const cached = textMasks.get(text);
    if (cached !== undefined) return cached;
    let mask = 0;
    for (const part of splitGenreText(text)) mask |= cachedNameMask(part);
    if (textMasks.size < MAX_CACHED_TEXTS) textMasks.set(text, mask);
    return mask;
}

/** Genre text of a catalog row: the SQLite column or the API field. */
export function catalogItemGenreText(item: unknown): string | null {
    if (!item || typeof item !== 'object') return null;
    const genre = (item as { genre?: unknown }).genre;
    return typeof genre === 'string' && genre !== '' ? genre : null;
}

/** Where the genre text of a row comes from. */
export type CatalogGenreTextReader = (item: unknown) => string | null;

function catalogItemGenreMask(
    item: unknown,
    textOf: CatalogGenreTextReader
): number {
    const text = textOf(item);
    return text === null ? 0 : genreMask(text);
}

/**
 * The genres one provider entry names, in canonical order, without
 * duplicates. Empty for missing, non-text or unknown input.
 */
export function catalogGenreKeys(text: unknown): readonly CatalogGenreKey[] {
    if (typeof text !== 'string' || text === '') return [];
    const mask = genreMask(text);
    return mask === 0
        ? []
        : CATALOG_GENRE_KEYS.filter((_, bit) => (mask & (1 << bit)) !== 0);
}

/**
 * Genres present in a list with their item counts, most frequent first.
 * An item with several genres counts once for each.
 */
export function buildCatalogGenreFacets(
    items: readonly unknown[],
    textOf: CatalogGenreTextReader = catalogItemGenreText
): CatalogGenreFacet[] {
    const counts = emptyGenreCounts();
    for (const item of items)
        addToCounts(counts, catalogItemGenreMask(item, textOf), 1);
    return facetsOf(counts);
}

/**
 * The same for a list known only by its distinct genre texts and how many
 * items carry each.
 */
export function buildGenreTextFacets(
    texts: readonly CountedGenreText[]
): CatalogGenreFacet[] {
    const counts = emptyGenreCounts();
    for (const [text, items] of texts) {
        addToCounts(counts, genreMask(text), items);
    }
    return facetsOf(counts);
}

/** The texts that name the genre, as the provider wrote them. */
export function genreTextsNaming(
    texts: readonly CountedGenreText[],
    genre: CatalogGenreKey
): string[] {
    const bit = 1 << CATALOG_GENRE_KEYS.indexOf(genre);
    return texts
        .filter(([text]) => (genreMask(text) & bit) !== 0)
        .map(([text]) => text);
}

const emptyGenreCounts = () =>
    new Array<number>(CATALOG_GENRE_KEYS.length).fill(0);

function addToCounts(counts: number[], genres: number, items: number): void {
    let mask = genres;
    while (mask !== 0) {
        const lowest = mask & -mask;
        counts[31 - Math.clz32(lowest)] += items;
        mask ^= lowest;
    }
}

function facetsOf(counts: readonly number[]): CatalogGenreFacet[] {
    return CATALOG_GENRE_KEYS.map((key, bit) => ({ key, count: counts[bit] }))
        .filter((facet) => facet.count > 0)
        .sort((a, b) => b.count - a.count);
}

/** TMDB's movie genre ids; "TV Movie" (10770) names no genre of the bar. */
const TMDB_MOVIE_GENRES: Readonly<Record<number, CatalogGenreKey>> = {
    28: 'action',
    12: 'adventure',
    16: 'animation',
    35: 'comedy',
    80: 'crime',
    99: 'documentary',
    18: 'drama',
    10751: 'family',
    14: 'fantasy',
    878: 'science_fiction',
    27: 'horror',
    53: 'thriller',
    9648: 'mystery',
    10749: 'romance',
    36: 'history',
    10752: 'war',
    10402: 'music',
    37: 'western',
};

/** TMDB genre ids as a genre text the bar reads; '' when none is known. */
export function tmdbMovieGenreText(genreIds: readonly number[]): string {
    return genreIds
        .map((id) => TMDB_MOVIE_GENRES[id]?.replace('_', ' '))
        .filter(Boolean)
        .join(', ');
}

/** Items of a list that name the genre; order is kept. */
export function filterByCatalogGenre<T>(
    items: T[],
    genre: CatalogGenreKey | null,
    textOf: CatalogGenreTextReader = catalogItemGenreText
): T[] {
    if (!genre) return items;
    const bit = 1 << CATALOG_GENRE_KEYS.indexOf(genre);
    return items.filter(
        (item) => (catalogItemGenreMask(item, textOf) & bit) !== 0
    );
}

/**
 * Coverage of a list for diagnostics: how many items carry genre text, how
 * many map to a known genre, and which names did not map.
 */
export function summarizeCatalogGenres(
    items: readonly unknown[],
    maxUnmapped = 20
): CatalogGenreSummary {
    let withGenre = 0;
    let withGenreText = 0;
    const unmapped = new Map<string, number>();
    for (const item of items) {
        const text = catalogItemGenreText(item);
        if (!text) continue;
        withGenreText += 1;
        if (genreMask(text) !== 0) withGenre += 1;
        for (const part of splitGenreText(text)) {
            if (cachedNameMask(part) !== 0) continue;
            const name = normalizeGenreName(part);
            if (name) unmapped.set(name, (unmapped.get(name) ?? 0) + 1);
        }
    }
    return {
        total: items.length,
        withGenre,
        withGenreText,
        facets: buildCatalogGenreFacets(items),
        unmapped: [...unmapped.entries()]
            .sort((a, b) => b[1] - a[1])
            .slice(0, maxUnmapped)
            .map(([name, count]) => ({ name, count })),
    };
}
