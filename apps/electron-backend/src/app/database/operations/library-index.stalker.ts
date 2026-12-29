import type BetterSqlite3 from 'better-sqlite3';
import {
    isStalkerSeriesItem,
    normalizeStalkerDate,
} from '@iptvnator/shared/interfaces';
import type { LibrarySourceRow } from './library-index.build';

/**
 * The Stalker side of the Library index: the local catalog copies
 * (`stalker-catalog-table.ts`). A content type takes part once a full pass
 * over it has finished; before that the copy holds only its first pages.
 */

/** Only the crawler writes a copy, and it dates each write in the state. */
export function stalkerSourceStamp(
    sqlite: BetterSqlite3.Database,
    playlistId: string
): string {
    return JSON.stringify(
        sqlite
            .prepare(
                `SELECT type, run, completed_at, updated_at
                 FROM stalker_catalog_state
                 WHERE playlist_id = ? AND completed_at IS NOT NULL
                 ORDER BY type`
            )
            .raw()
            .all(playlistId)
    );
}

/** A crawl dates every page; reading the copy again for each is wasted. */
export function isStalkerCopyBeingFilled(
    sqlite: BetterSqlite3.Database,
    playlistId: string
): boolean {
    return (
        sqlite
            .prepare(
                `SELECT 1 FROM stalker_catalog_state
                 WHERE playlist_id = ? AND completed_at IS NOT NULL
                   AND status = 'running'`
            )
            .get(playlistId) !== undefined
    );
}

function parseItem(payload: string): Record<string, unknown> {
    try {
        const item: unknown = JSON.parse(payload);
        return item && typeof item === 'object'
            ? (item as Record<string, unknown>)
            : {};
    } catch {
        return {};
    }
}

const text = (value: unknown): string =>
    typeof value === 'string' || typeof value === 'number'
        ? String(value).trim()
        : '';

function listedYear(value: unknown): number {
    return Number(/^(?:19|20)\d{2}(?!\d)/.exec(text(value))?.[0]) || 0;
}

/** Fewer descriptions say nothing about a whole portal. */
const MIN_DESCRIPTIONS = 20;
const SOURCE_LANGUAGE_SHARE = 0.9;
/** Letters of the other Cyrillic alphabets, from Belarusian to Kazakh. */
const OTHER_CYRILLIC = /[ўјљњћђџәғқңөұүһ]/i;

/** Told by letters only one of the two alphabets has. */
function descriptionLanguage(description: string): 'ru' | 'uk' | null {
    if (OTHER_CYRILLIC.test(description)) return null;
    const russian = /[ыэё]/i.test(description);
    const ukrainian = /[іїєґ]/i.test(description);
    if (russian === ukrainian) return null;
    return russian ? 'ru' : 'uk';
}

/**
 * The language nearly all descriptions of a portal are in: a guess at its
 * sound, as such a portal is made for viewers of that language. Languages in
 * Latin script are not told apart.
 */
function sourceLanguage(descriptions: readonly string[]): string | null {
    const written = descriptions.filter(Boolean);
    if (written.length < MIN_DESCRIPTIONS) return null;
    const languages = written.map(descriptionLanguage);
    return (
        ['ru', 'uk'].find(
            (code) =>
                languages.filter((language) => language === code).length >=
                written.length * SOURCE_LANGUAGE_SHARE
        ) ?? null
    );
}

/** The rows of a source's finished copies; writes their categories. */
export function readStalkerRows(
    sqlite: BetterSqlite3.Database,
    src: number,
    playlistId: string
): LibrarySourceRow[] {
    sqlite.prepare('DELETE FROM library_categories WHERE src = ?').run(src);
    const insert = sqlite.prepare(
        'INSERT INTO library_categories (src, type, category_id) VALUES (?, ?, ?)'
    );
    const categories = new Map<string, number>();
    const categoryOf = (type: string, id: string): number => {
        const key = `${type}:${id}`;
        let no = categories.get(key);
        if (no === undefined) {
            no = -Number(insert.run(src, type, id).lastInsertRowid);
            categories.set(key, no);
        }
        return no;
    };
    const copies = sqlite
        .prepare(
            `SELECT i.type, i.provider_id AS providerId, i.title,
                    i.category_id AS categoryId, i.added, i.payload
             FROM stalker_catalog_items i
             JOIN stalker_catalog_state s
               ON s.playlist_id = i.playlist_id AND s.type = i.type
              AND s.completed_at IS NOT NULL
             WHERE i.playlist_id = ?`
        )
        .all(playlistId) as {
        type: string;
        providerId: string;
        title: string;
        categoryId: string | null;
        added: string | null;
        payload: string;
    }[];
    const items = copies.map((copy) => parseItem(copy.payload));
    const language = sourceLanguage(
        items.map((item) => text(item['description']))
    );
    return copies.map((copy, index) => {
        const item = items[index];
        const original = text(item['o_name']);
        return {
            id: 0,
            xtreamId: 0,
            providerId: copy.providerId,
            title: copy.title || original,
            names: `${copy.title}\n${original}`,
            categoryId: categoryOf(copy.type, copy.categoryId ?? ''),
            // Portals list shows among their movies too.
            type:
                copy.type === 'series' || isStalkerSeriesItem(item)
                    ? 'series'
                    : 'movie',
            rating:
                [item['rating_imdb'], item['rating_kinopoisk']]
                    .map(text)
                    .find((rating) => Number.parseFloat(rating) > 0) ?? null,
            added: Date.parse(normalizeStalkerDate(copy.added)) || 0,
            releaseYear: null,
            sourceLanguage: language,
            listedYear: listedYear(item['year']),
            genre: text(item['genres_str']) || null,
        };
    });
}
