import {
    normalizeTitleKeys,
    PROVIDER_PIPE_CLASS,
    releaseTagYear,
} from '@iptvnator/shared/interfaces';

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

const PICTURE_TAG =
    /^(?:[248]k|uhd|fhd|qhd|hd|sd|hq|hdr(?:10)?\+?|dv|sdr|10bit|hevc|avc|av1|[hx]\.?26[45]|\d{3,4}[pi]|(?:blu-?ray|b[dr]rip|web(?:-?dl|-?rip)?|hdtv|hdrip|hdts|hdtc|cam|ts)|(?:19|20)\d{2})$/i;
const BITRATE = /\d+(?:[.,]\d+)?\s*[mk]bps/gi;

/** Spellings of one language that providers use side by side. */
const TAG_ALIASES: Readonly<Record<string, string>> = {
    ENG: 'EN',
    GER: 'DE',
    DEU: 'DE',
    FRA: 'FR',
    FRE: 'FR',
    SPA: 'ES',
    ESP: 'ES',
    ITA: 'IT',
    POR: 'PT',
    POL: 'PL',
    RUS: 'RU',
    TUR: 'TR',
    ALB: 'AL',
    GRE: 'GR',
    MUTLI: 'MULTI',
    'EX-YU': 'EXYU',
};

/** Words that start a category name without saying anything about a film. */
const CATEGORY_NOISE = new Set(['VOD', 'NEW', 'TOP', 'HOT', 'VIP', 'KIDS']);

const TAG = '[\\p{Lu}\\d+]{1,5}(?:[-\\s][\\p{Lu}\\d+]{1,6}){0,2}';
const LEADING_TAG = new RegExp(
    `^\\s*(?:${PROVIDER_PIPE_CLASS}\\s*(${TAG})\\s*${PROVIDER_PIPE_CLASS}` +
        `|[[(]\\s*(${TAG})\\s*[\\])]` +
        `|(${TAG})\\s*(?:${PROVIDER_PIPE_CLASS}|\\s-|-\\s|:\\s))`,
    'u'
);
const BRACKETS = /\[([^\][]*)\]|\(([^()]*)\)|\{([^{}]*)\}/g;
const TRAILING_TAG = /[\s_-]([A-Z]{2,5})$/;
/** Audio marks that title normalization drops, wherever they stand. */
const AUDIO_MARK =
    /(?<![\p{L}\p{N}])(?:multi|multisub|vostfr|vf|vo|dub|dubbed|sub|subs)(?![\p{L}\p{N}])/giu;

/** What two rows are compared by. */
export interface CatalogVersionKey {
    /** Equal for rows that may be one film; empty for rows that never are */
    readonly key: string;
    readonly year: number | null;
    /** File name of the poster, or empty when it proves nothing */
    readonly poster: string;
}

/** Tag without its picture parts: "4K-DE" is DE, "4K" is nothing. */
function plainTag(raw: string | undefined): string {
    const tag = (raw ?? '').toUpperCase();
    return (
        TAG_ALIASES[tag] ??
        tag
            .split(/[-\s]+/)
            .filter((part) => part && !PICTURE_TAG.test(part))
            .map((part) => TAG_ALIASES[part] ?? part)
            .join('-')
    );
}

function leadingTag(value: string): string {
    const match = LEADING_TAG.exec(value);
    return plainTag(match?.[1] ?? match?.[2] ?? match?.[3]);
}

/** The language tag a category name starts with, or empty. */
export function categoryVersionTag(name: string | null | undefined): string {
    const tag = leadingTag(name ?? '');
    return CATEGORY_NOISE.has(tag) ? '' : tag;
}

function bracketText(title: string): string {
    const words: string[] = [];
    for (const match of title.matchAll(BRACKETS)) {
        const text = (match[1] ?? match[2] ?? match[3] ?? '').replace(
            BITRATE,
            ' '
        );
        const tag = TAG_ALIASES[text.trim().toUpperCase()];
        for (const word of tag ? [tag] : text.split(/[\s,/|&]+/)) {
            if (word && !PICTURE_TAG.test(word)) {
                words.push(
                    (TAG_ALIASES[word.toUpperCase()] ?? word).toLowerCase()
                );
            }
        }
    }
    return words.join(' ');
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
    title: string,
    posterUrl: unknown,
    categoryTag: string
): CatalogVersionKey {
    const { base, trailingYear } = normalizeTitleKeys(title);
    // Without a bracket the year can only be the trailing one.
    const year = /[[(]/.test(title) ? releaseTagYear(title) : trailingYear;
    const poster = posterName(posterUrl);
    if (!base) {
        return { key: '', year, poster };
    }

    const ownTag = leadingTag(title);
    const bare = title.replace(BRACKETS, ' ').trim();
    const trailing = plainTag(TRAILING_TAG.exec(bare)?.[1]);
    const audio = (title.match(AUDIO_MARK) ?? []).map((mark) =>
        mark.toLowerCase()
    );
    return {
        key: [
            base,
            ownTag || categoryTag,
            trailing,
            bracketText(title),
            [...new Set(audio)].sort().join(' '),
        ].join('|'),
        year,
        poster,
    };
}

/**
 * Splits rows into films, each film's rows in the given order. Films keep
 * the order of their first row, so the first page of a list stays the first
 * page.
 */
export function groupCatalogVersions<T>(
    rows: readonly T[],
    keyOf: (row: T) => CatalogVersionKey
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
                if (film.length > 1 && film.length <= MAX_VERSIONS) {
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
