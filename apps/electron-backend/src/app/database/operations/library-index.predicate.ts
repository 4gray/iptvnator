import type BetterSqlite3 from 'better-sqlite3';
import {
    LIBRARY_LANGUAGE_NOT_STATED,
    type LibraryFilter,
    type LibraryQuality,
} from '@iptvnator/shared/interfaces';
import { CATALOG_GENRE_KEYS } from '@iptvnator/shared/interfaces/catalog-genres';
import { isParentalLockActive } from '../parental-lock-state';
import {
    buildContentTitleFtsMatchQuery,
    buildGlobPrefixPatterns,
    buildLikePatterns,
    getSqlSearchTokenGroups,
    isShortSearchTokenGroup,
} from './content-search.util';

/** A Library filter as SQL: shared by the page read and the counts. */
export const LIBRARY_QUALITIES: readonly (LibraryQuality | null)[] = [
    null,
    'SD',
    'HD',
    'FHD',
    '4K',
];

/** The columns of a copy a filter reads. */
export interface LibraryCopyColumns {
    readonly src: number;
    readonly categoryId: number;
    readonly lang: string | null;
    readonly sub: string | null;
    readonly quality: number;
    readonly genres: number;
    readonly year: number;
}

export interface Predicate {
    readonly sql: (alias: string) => string;
    readonly params: readonly unknown[];
    /** The same test for a copy already read (the copies of one card). */
    readonly matches: (copy: LibraryCopyColumns) => boolean;
}

function hiddenCategoriesSql(): string {
    const locked = isParentalLockActive() ? ' OR coalesce(locked, 0) = 1' : '';
    return `SELECT id FROM categories WHERE coalesce(hidden, 0) = 1${locked}`;
}

/**
 * What decides which categories take part right now. An answer kept for one
 * state must not be given for another: a category hidden or locked since
 * then would still show its titles.
 */
export function libraryVisibilityState(sqlite: BetterSqlite3.Database): string {
    const row = sqlite
        .prepare(
            `SELECT group_concat(id) AS ids FROM (${hiddenCategoriesSql()})`
        )
        .get() as { ids: string | null };
    return `${isParentalLockActive()}:${row.ids ?? ''}`;
}

/**
 * The titles a search finds, as keys: a card found by one copy keeps all of
 * them. Words of three letters and more are looked up in the title index of
 * `content`; it holds no shorter ones, so those are read from the titles it
 * found ("signal 4k"), or from the start of every title when alone.
 */
function searchSql(text: string): { sql: string; params: string[] } | null {
    const words = getSqlSearchTokenGroups(text);
    if (!words.length) return null;
    const short = words.filter(isShortSearchTokenGroup);
    const match = buildContentTitleFtsMatchQuery(text);
    const column = match ? 'c.title' : 't.title';
    const params: string[] = match ? [match] : [];
    const tests = short.map((tokens, index) => {
        const prefix = !match && index === 0;
        const patterns = tokens.flatMap((token) =>
            prefix ? buildGlobPrefixPatterns(token) : buildLikePatterns(token)
        );
        params.push(...patterns);
        const test = prefix
            ? `${column} GLOB ?`
            : `${column} LIKE ? ESCAPE '\\'`;
        return ` AND (${patterns.map(() => test).join(' OR ')})`;
    });
    return {
        sql: match
            ? `SELECT t.key FROM content_title_fts f
               CROSS JOIN library_items t INDEXED BY ix_library_content
                   ON t.content_id = f.rowid
               JOIN content c ON c.id = f.rowid
               WHERE f.content_title_fts MATCH ?${tests.join('')}`
            : `SELECT t.key FROM library_items t INDEXED BY ix_library_title
               WHERE t.kind IN (0, 1)${tests.join('')}`,
        params,
    };
}

/** The filter as SQL over one alias; `scopeOnly` keeps kind and sources. */
export function libraryPredicate(
    sqlite: BetterSqlite3.Database,
    filter: LibraryFilter,
    scopeOnly = false
): Predicate {
    const parts: string[] = ['$.kind = ?'];
    const params: unknown[] = [filter.kind === 'series' ? 1 : 0];
    parts.push(`$.category_id NOT IN (${hiddenCategoriesSql()})`);

    const excludedSources = new Set<number>();
    const excluded = (filter.excludedPlaylistIds ?? []).filter(Boolean);
    if (excluded.length) {
        const sources = sqlite
            .prepare(
                `SELECT no FROM library_sources
                 WHERE playlist_id IN (${excluded.map(() => '?').join(', ')})`
            )
            .all(...excluded) as { no: number }[];
        sources.forEach((source) => excludedSources.add(Number(source.no)));
        if (excludedSources.size) {
            parts.push(`$.src NOT IN (${[...excludedSources].join(', ')})`);
        }
    }
    if (!scopeOnly) {
        const search = filter.text ? searchSql(filter.text) : null;
        if (search) {
            parts.push(`$.key IN (${search.sql})`);
            params.push(...search.params);
        }
        const languages = (filter.languages ?? []).filter(
            (language) => language !== LIBRARY_LANGUAGE_NOT_STATED
        );
        const notStated = (filter.languages ?? []).includes(
            LIBRARY_LANGUAGE_NOT_STATED
        );
        const either: string[] = [];
        if (languages.length) {
            const marks = languages.map(() => '?').join(', ');
            either.push(`$.lang IN (${marks})`, `$.sub IN (${marks})`);
            params.push(...languages, ...languages);
        }
        if (notStated) either.push('($.lang IS NULL AND $.sub IS NULL)');
        if (either.length) parts.push(`(${either.join(' OR ')})`);

        const quality = LIBRARY_QUALITIES.indexOf(filter.quality ?? null);
        if (quality > 0) {
            parts.push('$.quality = ?');
            params.push(quality);
        }
        const bit = filter.genre
            ? (CATALOG_GENRE_KEYS as readonly string[]).indexOf(filter.genre)
            : -1;
        if (bit >= 0) {
            parts.push('($.genres & ?) != 0');
            params.push(1 << bit);
        }
        if (filter.yearFrom) {
            parts.push('$.year >= ?');
            params.push(Math.trunc(filter.yearFrom));
        }
        if (filter.yearTo) {
            parts.push('$.year BETWEEN 1 AND ?');
            params.push(Math.trunc(filter.yearTo));
        }
    }
    const template = parts.join(' AND ');
    return {
        sql: (alias) => template.split('$').join(alias),
        params,
        matches: copyMatcher(sqlite, filter, excludedSources, scopeOnly),
    };
}

function copyMatcher(
    sqlite: BetterSqlite3.Database,
    filter: LibraryFilter,
    excludedSources: ReadonlySet<number>,
    scopeOnly: boolean
): (copy: LibraryCopyColumns) => boolean {
    const hidden = new Set(
        (sqlite.prepare(hiddenCategoriesSql()).all() as { id: number }[]).map(
            (row) => row.id
        )
    );
    const chosen = scopeOnly ? [] : (filter.languages ?? []);
    const languages = new Set(
        chosen.filter((language) => language !== LIBRARY_LANGUAGE_NOT_STATED)
    );
    const notStated = chosen.includes(LIBRARY_LANGUAGE_NOT_STATED);
    const quality = scopeOnly
        ? 0
        : LIBRARY_QUALITIES.indexOf(filter.quality ?? null);
    const bit =
        !scopeOnly && filter.genre
            ? (CATALOG_GENRE_KEYS as readonly string[]).indexOf(filter.genre)
            : -1;
    const from = scopeOnly ? 0 : Math.trunc(filter.yearFrom || 0);
    const to = scopeOnly ? 0 : Math.trunc(filter.yearTo || 0);
    return (copy) => {
        if (hidden.has(copy.categoryId) || excludedSources.has(copy.src)) {
            return false;
        }
        if (chosen.length) {
            const named =
                (copy.lang !== null && languages.has(copy.lang)) ||
                (copy.sub !== null && languages.has(copy.sub));
            const silent = copy.lang === null && copy.sub === null;
            if (!named && !(notStated && silent)) return false;
        }
        if (quality > 0 && copy.quality !== quality) return false;
        if (bit >= 0 && (copy.genres & (1 << bit)) === 0) return false;
        if (from && copy.year < from) return false;
        return !(to && !(copy.year >= 1 && copy.year <= to));
    };
}

export function isLibraryFiltered(filter: LibraryFilter): boolean {
    return Boolean(
        filter.text ||
        filter.languages?.length ||
        filter.quality ||
        filter.genre ||
        filter.yearFrom ||
        filter.yearTo
    );
}
