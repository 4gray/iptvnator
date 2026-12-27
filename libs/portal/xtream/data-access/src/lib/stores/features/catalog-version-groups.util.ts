import {
    normalizeTitleKeys,
    releaseTagYear,
} from '@iptvnator/shared/interfaces';
import { AMBIGUOUS_TAGS, LANGUAGE_TAGS } from '@iptvnator/portal/shared/util';
import {
    audioMarks,
    BRACKETS,
    bracketWords,
    type CategoryVersionTag,
    EXTRA_SUBTITLES,
    leadingTag,
    plainTag,
    SUBTITLE_MARKS,
    TRAILING_TAG,
} from './catalog-version-tags.util';

/**
 * Which catalog rows are the same film in several versions (HD, 4K, a second
 * upload), so that the grid can show one card for them.
 *
 * A wrong merge hides a film, a missed one leaves two cards as before, so
 * every doubt keeps rows apart: a different or one-sided language tag, text
 * in brackets that is not a picture tag ("(Part 2)", "[Extended]"), two
 * stated years, or a shared name with neither a year nor a poster in common.
 */

/** Longer "versions" lists are a placeholder name, not one film. */
const MAX_VERSIONS = 12;

/** What two rows are compared by. */
export interface CatalogVersionKey {
    /** Equal for rows that may be one film; empty for rows that never are */
    readonly key: string;
    readonly year: number | null;
    /** File name of the poster, or empty when it proves nothing */
    readonly poster: string;
}

function posterName(url: unknown): string {
    if (typeof url !== 'string') {
        return '';
    }
    const name = url.split(/[?#]/)[0].split('/').pop() ?? '';
    const stem = name.replace(/\.\w{2,5}$/, '').toLowerCase();
    // Short names and bare size folders are shared by unrelated films.
    return stem.length < 8 || /^w\d+_and_h\d+/.test(stem) ? '' : stem;
}

export function catalogVersionKey(
    rawTitle: string,
    posterUrl: unknown,
    category: CategoryVersionTag,
    acrossLanguages = false
): CatalogVersionKey {
    const title = rawTitle.replace(EXTRA_SUBTITLES, ' ');
    // The movie page finds the versions by this name (`findTitleSources`), so
    // it is used as it is: a name joined only here would hide a copy for good.
    const { base, trailingYear } = normalizeTitleKeys(rawTitle);
    // Without a bracket the year can only be the trailing one.
    const year = /[[({]/.test(title) ? releaseTagYear(title) : trailingYear;
    const poster = posterName(posterUrl);
    if (!base) {
        return { key: '', year, poster };
    }

    // A tag that is still in the normalized name is the name ("ORB - 2023").
    const words = base.split(' ');
    const lead = leadingTag(title);
    const inName = lead?.toLowerCase().split(/[-\s]/)[0] === words[0];
    const bare = title.replace(BRACKETS, ' ').trim();
    const last = TRAILING_TAG.exec(bare)?.[1];
    const trailing =
        last?.toLowerCase() === words[words.length - 1] ? '' : plainTag(last);
    const own = (inName ? '' : plainTag(lead)) || trailing;
    // The category may name the language more exactly: IN-TA for IN.
    const language =
        !own || category.language.startsWith(`${own}-`)
            ? category.language
            : own;
    if (acrossLanguages) {
        // Dubbed, subtitled and tagged copies are one film; words that name
        // no language ("Extended") still tell releases apart.
        return {
            key: [
                base,
                namesLanguage(trailing) ? '' : trailing,
                bracketWords(title)
                    .filter(
                        (word) =>
                            !namesLanguage(plainTag(word)) &&
                            !SUBTITLE_MARKS.has(word.toLowerCase()) &&
                            !SUBTITLE_MARKS.has(`[${word}]`.toLowerCase())
                    )
                    .join(' ')
                    .toLowerCase(),
            ].join('|'),
            year,
            poster,
        };
    }
    return {
        key: [
            base,
            language,
            trailing === language ? '' : trailing,
            bracketWords(title)
                .filter((word) => plainTag(word) !== language)
                .filter(
                    (word) => !SUBTITLE_MARKS.has(`[${word}]`.toLowerCase())
                )
                .join(' ')
                .toLowerCase(),
            audioMarks(title, category),
        ].join('|'),
        year,
        poster,
    };
}

function namesLanguage(tag: string): boolean {
    return LANGUAGE_TAGS.has(tag) || AMBIGUOUS_TAGS.has(tag);
}

/**
 * Splits rows into films, each film's rows in the given order. Films keep
 * the order of their first row, so the first page of a list stays the first
 * page.
 */
export function groupCatalogVersions<T>(
    rows: readonly T[],
    keyOf: (row: T) => CatalogVersionKey,
    maxVersions = MAX_VERSIONS
): T[][] {
    const candidates = new Map<string, T[]>();
    for (const row of rows) {
        const { key } = keyOf(row);
        const same = key ? candidates.get(key) : undefined;
        if (same) {
            same.push(row);
        } else if (key) {
            candidates.set(key, [row]);
        }
    }

    const filmOf = new Map<T, T[]>();
    for (const same of candidates.values()) {
        if (same.length > 1) {
            for (const film of splitByEvidence(same, keyOf)) {
                if (film.length > 1 && film.length <= maxVersions) {
                    film.forEach((row) => filmOf.set(row, film));
                }
            }
        }
    }

    const position = new Map<T[], T[]>();
    const films: T[][] = [];
    for (const row of rows) {
        const film = filmOf.get(row);
        const placed = film && position.get(film);
        if (placed) {
            placed.push(row);
            continue;
        }
        const own = [row];
        if (film) {
            position.set(film, own);
        }
        films.push(own);
    }
    return films;
}

/** Rows with one key are one film only when a year or a poster agrees. */
function splitByEvidence<T>(
    rows: readonly T[],
    keyOf: (row: T) => CatalogVersionKey
): T[][] {
    const films: T[][] = [];
    // Dated rows first: an undated row must not bridge two different years.
    const dated = rows.filter((row) => keyOf(row).year !== null);
    const undated = rows.filter((row) => keyOf(row).year === null);
    for (const row of [...dated, ...undated]) {
        const own = keyOf(row);
        const film = films.find(
            (members) =>
                members.every((member) => {
                    const { year } = keyOf(member);
                    return !own.year || !year || own.year === year;
                }) &&
                members.some((member) => {
                    const other = keyOf(member);
                    return (
                        (own.year !== null && own.year === other.year) ||
                        (own.poster !== '' && own.poster === other.poster)
                    );
                })
        );
        if (film) {
            film.push(row);
        } else {
            films.push([row]);
        }
    }
    return films;
}
