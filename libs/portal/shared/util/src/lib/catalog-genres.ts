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
const LOOKUP = new Map<string, CatalogGenreKey>(
    ([] as (readonly [string, CatalogGenreKey])[]).concat(
        ...CATALOG_GENRE_KEYS.map((key) =>
            CATALOG_GENRE_NAMES[key]
                .split('|')
                .map((name) => [normalizeGenreName(name), key] as const)
        )
    )
);

const STEMS = CATALOG_GENRE_STEMS.split('|').map((pair) => {
    const [stem, key] = pair.split(':');
    return [normalizeGenreName(stem), key as CatalogGenreKey] as const;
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

function stemKey(word: string): CatalogGenreKey | null {
    // "мелодрама" must win over "драм": keep the longest matching stem
    let best: readonly [string, CatalogGenreKey] | null = null;
    for (const stem of STEMS) {
        if (
            word.startsWith(stem[0]) &&
            (!best || stem[0].length > best[0].length)
        ) {
            best = stem;
        }
    }
    return best ? best[1] : null;
}

/**
 * Genres of one name. A whole known name wins ("Science Fiction"); otherwise
 * each word, or pair of words, counts on its own, so descriptive names such
 * as "Disaster Action Thriller" or "Криминальная драма" still place.
 */
function keysForName(name: string): CatalogGenreKey[] {
    const normalized = normalizeGenreName(name);
    const exact = LOOKUP.get(normalized);
    if (exact) return [exact];

    const words = normalized.split(' ').filter(Boolean);
    const keys: CatalogGenreKey[] = [];
    for (let index = 0; index < words.length; index += 1) {
        const pair = LOOKUP.get(`${words[index]} ${words[index + 1]}`);
        if (pair) {
            keys.push(pair);
            index += 1;
            continue;
        }
        const key = LOOKUP.get(words[index]) ?? stemKey(words[index]);
        if (key) keys.push(key);
    }
    return keys;
}

const MAX_CACHED_TEXTS = 20_000;
const keyCache = new Map<string, readonly CatalogGenreKey[]>();

function splitGenreText(text: string): string[] {
    return text
        .split(SEPARATORS)
        .map((part) => part.trim())
        .filter((part) => part.length > 0);
}

/**
 * The genres one provider entry names, in canonical order, without
 * duplicates. Empty for missing, non-text or unknown input.
 */
export function catalogGenreKeys(text: unknown): readonly CatalogGenreKey[] {
    if (typeof text !== 'string' || text.trim() === '') return [];
    const cached = keyCache.get(text);
    if (cached) return cached;

    const found = new Set<CatalogGenreKey>();
    for (const part of splitGenreText(text)) {
        for (const key of keysForName(part)) found.add(key);
    }
    const keys = CATALOG_GENRE_KEYS.filter((key) => found.has(key));
    if (keyCache.size >= MAX_CACHED_TEXTS) keyCache.clear();
    keyCache.set(text, keys);
    return keys;
}

/** Genre text of a catalog row: the SQLite column or the API field. */
function catalogItemGenreText(item: unknown): string | null {
    if (!item || typeof item !== 'object') return null;
    const genre = (item as { genre?: unknown }).genre;
    return typeof genre === 'string' && genre.trim() !== '' ? genre : null;
}

/**
 * Genres present in a list with their item counts, most frequent first.
 * An item with several genres counts once for each.
 */
export function buildCatalogGenreFacets(
    items: readonly unknown[]
): CatalogGenreFacet[] {
    const counts = new Map<CatalogGenreKey, number>();
    for (const item of items) {
        for (const key of catalogGenreKeys(catalogItemGenreText(item))) {
            counts.set(key, (counts.get(key) ?? 0) + 1);
        }
    }
    return CATALOG_GENRE_KEYS.filter((key) => counts.has(key))
        .map((key) => ({ key, count: counts.get(key) ?? 0 }))
        .sort((a, b) => b.count - a.count);
}

/** Items of a list that name the genre; order is kept. */
export function filterByCatalogGenre<T>(
    items: T[],
    genre: CatalogGenreKey | null
): T[] {
    if (!genre) return items;
    return items.filter((item) =>
        catalogGenreKeys(catalogItemGenreText(item)).includes(genre)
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
        if (catalogGenreKeys(text).length > 0) withGenre += 1;
        for (const part of splitGenreText(text)) {
            if (keysForName(part).length > 0) continue;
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
