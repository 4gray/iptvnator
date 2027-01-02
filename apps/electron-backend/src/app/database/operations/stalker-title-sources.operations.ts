import {
    extractYear,
    isStalkerSeriesItem,
    normalizeTitleKeys,
    type VodSourceCandidateRow,
} from '@iptvnator/shared/interfaces';
import type { AppDatabase } from '../database.types';
import {
    filterWords,
    isHidden,
    parseObject,
    readCandidateNames,
    readRows,
    rowKeyOf,
} from './stalker-title-match.operations';
import {
    confirmSameFilm,
    wantedFilm,
    yearFromOtherName,
    type ConfirmedFilm,
} from './title-source-match.util';

/**
 * The Stalker side of `DB_FIND_TITLE_SOURCES`: the same movie in the finished
 * local copies of the user's Stalker catalogs.
 *
 * The rows are read as `DB_MATCH_TITLES` reads them and confirmed by the rule
 * the Xtream copies go through. A row is compared under the portal's title
 * and, failing that, its original one. Hidden categories are left out here;
 * the parental lock is the renderer's to apply.
 */

/** The words of the title that a copy tagged in another way also carries. */
function searchWords(title: string, base: string): string[] {
    const kept = new Set(base.split(' '));
    const words = title
        .split(/[^\p{L}\p{N}\p{M}]+/u)
        .filter((word) => word && kept.has(normalizeTitleKeys(word).base));
    return filterWords(words.length > 0 ? words.join(' ') : title);
}

/**
 * A pin, a playback position and the row itself are kept by a number, so a
 * movie the portal numbers in another way cannot be offered.
 */
function numericId(providerId: string): number | null {
    const id = /^\d+$/.test(providerId) ? Number(providerId) : NaN;
    return Number.isSafeInteger(id) && id > 0 ? id : null;
}

const textOf = (value: unknown): string =>
    typeof value === 'string' || typeof value === 'number' ? String(value) : '';

export async function findStalkerTitleSources(
    db: AppDatabase,
    request: { title: string; year?: number | null }
): Promise<VodSourceCandidateRow[]> {
    const { title, year } = request;
    const wanted = typeof title === 'string' ? wantedFilm(title, year) : null;
    const words = wanted ? searchWords(title, wanted.keys.base) : [];
    if (!wanted || words.length === 0) {
        return [];
    }

    try {
        const names = (
            await readCandidateNames(db, [{ words }], { anyAccent: true })
        ).filter(
            (name) =>
                name.type === 'vod' &&
                [name.title, name.original].some((text) =>
                    confirmSameFilm(wanted, text)
                )
        );
        const rows = await readRows(db, names.map(rowKeyOf));

        const sources: VodSourceCandidateRow[] = [];
        for (const name of names) {
            const row = rows.get(rowKeyOf(name));
            const item =
                row && !isHidden(row) ? parseObject(row.payload) : null;
            const id = numericId(name.provider_id);
            // A show can be listed among the movies.
            if (!row || !item || id === null || isStalkerSeriesItem(item)) {
                continue;
            }
            const stated = extractYear(textOf(item['year']), null);
            const match: ConfirmedFilm | null =
                confirmSameFilm(
                    wanted,
                    name.title,
                    stated ?? yearFromOtherName(name.original, name.title)
                ) ??
                confirmSameFilm(
                    wanted,
                    name.original,
                    stated ?? yearFromOtherName(name.title, name.original)
                );
            if (!match) {
                continue;
            }
            sources.push({
                playlistId: row.playlist_id,
                playlistName: row.playlist_name,
                categoryId: 0,
                xtreamId: id,
                title: name.title,
                posterUrl: null,
                matchConfidence: match.confidence,
                year: match.year,
                stalker: {
                    providerId: row.provider_id,
                    categoryId: row.category_id,
                    item,
                },
            });
        }
        return sources;
    } catch {
        // A stored payload that is not JSON: no copies, not a failed request.
        return [];
    }
}
