import { PROVIDER_PIPE_CLASS } from '@iptvnator/shared/interfaces';
import {
    AMBIGUOUS_TAGS,
    CATEGORY_WORDS,
    INDIAN_LANGUAGES,
    INDIAN_PARTS,
    isIndianLanguage,
    LANGUAGE_TAGS,
    MULTI_LANGUAGE,
    SERVICE_TAGS,
    SUBTITLED_TAGS,
} from './catalog-label-vocabulary';
import type { CatalogLabels, CatalogQuality } from './catalog-label.model';
import {
    type CategoryLabels,
    NO_CATEGORY_LABELS,
    readCategoryLabels,
} from './catalog-category-label';
import { readQuality } from './catalog-quality-label';
import {
    hasCountryMark,
    readTrailingLabels,
    type TrailingSound,
} from './catalog-trailing-labels';

/** One row of a catalog, as the reader needs it. */
export interface CatalogLabelRow {
    readonly title: string;
    readonly categoryId: number;
}

export interface CatalogLabelReader {
    read(title: string, categoryId: number): CatalogLabels;
}

const TAG = '[\\p{Lu}\\d+]{1,6}(?:-[\\p{Lu}\\d+]{1,6}){0,2}';
/** "|DE| Name", "[DE] Name", "DE | Name", "DE - Name", "DE: Name". */
const LEADING = new RegExp(
    `^\\s*(?:${PROVIDER_PIPE_CLASS}\\s*(${TAG})\\s*${PROVIDER_PIPE_CLASS}\\s*` +
        `|[[(]\\s*(${TAG})\\s*[\\])]\\s*[-:]?\\s*` +
        `|(${TAG})\\s*(?:${PROVIDER_PIPE_CLASS}|[★•●◉▶►✨]+)\\s*` +
        `|(${TAG})\\s*(?:-\\s+|:\\s+))`,
    'u'
);
/** A dash or colon also follows names ("IT - Chapter Two"). */
const MIN_USES_OF_A_TAG = 3;
/** So many "(US)" and "(GB)" say that the source marks where shows are from. */
const MIN_COUNTRY_MARKS = 3;
const SPELLED_OUT = /^\s*(\p{Lu}{4,10})\s+-\s+/u;
const BARE_YEAR = /^\s*[[(]?(?:19|20)\d{2}[\])]?\s*$/;
/** Share of its categories that must agree on what a tag means. */
const MIN_AGREEMENT = 0.6;

interface LeadingTag {
    readonly tag: string;
    readonly length: number;
    readonly weak: boolean;
}

function leadingTag(title: string): LeadingTag | null {
    const match = LEADING.exec(title);
    const tag = match?.[1] ?? match?.[2] ?? match?.[3] ?? match?.[4];
    return match && tag
        ? { tag, length: match[0].length, weak: match[4] !== undefined }
        : null;
}

interface TagMeaning {
    readonly language: string | null;
    readonly subtitles: string | null;
    readonly quality: CatalogQuality | null;
    /** Every part was read, so the tag may leave the title. */
    readonly complete: boolean;
}

const UNREAD: TagMeaning = {
    language: null,
    subtitles: null,
    quality: null,
    complete: false,
};

function subtitleMark(part: string): boolean {
    return /^(?:SUBS?|S)$/.test(part);
}

/** "4K-DE", "BE-NL", "AR-SUBS", "IN-TA". `meaningOf` knows the source. */
function readTag(
    tag: string,
    meaningOf: (tag: string) => string | null
): TagMeaning {
    const pair = SUBTITLED_TAGS.get(tag);
    if (pair) {
        return {
            language: pair[0],
            subtitles: pair[1],
            quality: null,
            complete: true,
        };
    }
    const whole = meaningOf(tag);
    if (whole) return { ...UNREAD, language: whole, complete: true };

    const parts = tag.split('-');
    const indian = parts.indexOf('IN');
    if (indian >= 0 && parts[indian + 1]) {
        const [quality] = parts.slice(0, indian);
        return {
            language: INDIAN_PARTS.get(parts[indian + 1]) ?? INDIAN_LANGUAGES,
            subtitles: null,
            quality: readQuality(quality),
            complete: true,
        };
    }

    let language: string | null = null;
    let quality: CatalogQuality | null = null;
    let subtitled = false;
    let complete = true;
    for (const part of parts) {
        const partQuality = readQuality(part);
        const meaning = meaningOf(part);
        if (partQuality) quality = partQuality;
        else if (meaning) language = meaning;
        else if (subtitleMark(part)) subtitled = true;
        else if (SERVICE_TAGS.has(part)) continue;
        // "BE-NL", "AF-EN": a country in front of its language.
        else if (part !== parts[0] || !parts[1] || !meaningOf(parts[1]))
            complete = false;
    }
    if (subtitled && language && language !== MULTI_LANGUAGE) {
        return { language: null, subtitles: language, quality, complete };
    }
    return { language, subtitles: null, quality, complete };
}

/**
 * Reads the labels of one source. The rows teach it what the source means by
 * a tag with several meanings: "CH" in the category "China" is Chinese. A
 * tag nobody explains stays unread and stays in the title.
 *
 * Without rows (a first page shown ahead of the list) the same rules apply
 * with nothing learned.
 */
export function createCatalogLabelReader(
    categories: ReadonlyMap<number, string>,
    rows: Iterable<CatalogLabelRow> | null
): CatalogLabelReader {
    const categoryLabels = new Map<number, CategoryLabels>();
    categories.forEach((name, id) =>
        categoryLabels.set(id, readCategoryLabels(name))
    );
    const categoryOf = (id: number) =>
        categoryLabels.get(id) ?? NO_CATEGORY_LABELS;

    const learned = rows ? learnTags(rows, categoryOf) : null;
    const meaningOf = (tag: string): string | null => {
        const known = LANGUAGE_TAGS.get(tag);
        if (known) return known;
        const taught = learned?.meanings.get(tag);
        if (taught) return taught;
        const fallback = AMBIGUOUS_TAGS.get(tag)?.[0];
        return fallback && fallback !== '?' ? fallback : null;
    };

    const tags = new Map<string, TagMeaning>();
    const tagMeaning = (lead: LeadingTag): TagMeaning => {
        if (
            lead.weak &&
            learned &&
            (learned.uses.get(lead.tag) ?? 0) < MIN_USES_OF_A_TAG
        ) {
            return UNREAD;
        }
        let meaning = tags.get(lead.tag);
        if (!meaning) {
            meaning = readTag(lead.tag, meaningOf);
            tags.set(lead.tag, meaning);
        }
        return meaning;
    };

    return {
        read: (title, categoryId) =>
            readLabels(
                title,
                categoryOf(categoryId),
                tagMeaning,
                (learned?.countryMarks ?? 0) >= MIN_COUNTRY_MARKS
            ),
    };
}

interface LearnedTags {
    readonly uses: ReadonlyMap<string, number>;
    readonly meanings: ReadonlyMap<string, string>;
    readonly countryMarks: number;
}

function learnTags(
    rows: Iterable<CatalogLabelRow>,
    categoryOf: (id: number) => CategoryLabels
): LearnedTags {
    const uses = new Map<string, number>();
    const votes = new Map<string, Map<string, number>>();
    let countryMarks = 0;
    for (const row of rows) {
        if (hasCountryMark(row.title)) countryMarks++;
        const lead = leadingTag(row.title);
        if (!lead) continue;
        uses.set(lead.tag, (uses.get(lead.tag) ?? 0) + 1);
        // "4K-GE" says as much about GE as "GE" does.
        for (const tag of lead.tag.split('-')) {
            const meanings = AMBIGUOUS_TAGS.get(tag);
            if (!meanings) continue;
            const { language, ambiguous } = categoryOf(row.categoryId);
            const vote = ambiguous ? '' : (language ?? '');
            const count = votes.get(tag) ?? new Map<string, number>();
            count.set(vote, (count.get(vote) ?? 0) + 1);
            votes.set(tag, count);
        }
    }
    const meanings = new Map<string, string>();
    votes.forEach((count, tag) => {
        const candidates = AMBIGUOUS_TAGS.get(tag) ?? [];
        let stated = 0;
        let best = '';
        count.forEach((rowCount, language) => {
            if (language === '') return;
            stated += rowCount;
            if (!best || rowCount > (count.get(best) ?? 0)) best = language;
        });
        if (
            best &&
            candidates.includes(best) &&
            (count.get(best) ?? 0) >= stated * MIN_AGREEMENT
        ) {
            meanings.set(tag, best);
        }
    });
    return { uses, meanings, countryMarks };
}

function readLabels(
    raw: string,
    category: CategoryLabels,
    tagMeaning: (lead: LeadingTag) => TagMeaning,
    marksCountries: boolean
): CatalogLabels {
    const lead = leadingTag(raw);
    // "IT - 2017" is a film and its year.
    const named = !!lead?.weak && BARE_YEAR.test(raw.slice(lead.length));
    const tag = lead && !named ? tagMeaning(lead) : UNREAD;
    const untagged = lead && tag.complete ? raw.slice(lead.length) : raw;
    const spelled = tag.complete ? spelledLanguage(untagged) : null;
    const trailing = readTrailingLabels(
        spelled?.title ?? untagged,
        marksCountries
    );

    const stated = spelled?.language ?? tag.language ?? trailing.language;
    const name = trailing.title.trim();
    // A name made of labels only ("4K") keeps them.
    const isName = /[\p{L}\p{N}]/u.test(name);
    return {
        ...withTrailingSound(
            soundOf(stated, tag.subtitles, category),
            trailing.sound
        ),
        quality:
            tag.quality ??
            readQuality(trailing.title) ??
            readQuality(raw) ??
            category.quality,
        title: !named && isName ? name : raw.trim(),
        year: isName ? trailing.year : null,
    };
}

/** "IN - TAMIL - Name" spells out what the tag leaves open. */
function spelledLanguage(
    title: string
): { readonly language: string; readonly title: string } | null {
    const match = SPELLED_OUT.exec(title);
    const language = match && CATEGORY_WORDS.get(match[1].toLowerCase());
    return language ? { language, title: title.slice(match[0].length) } : null;
}

type Sound = Pick<CatalogLabels, 'language' | 'subtitles'>;

/** The title's own words before those of the category. */
function soundOf(
    stated: string | null,
    subtitles: string | null,
    category: CategoryLabels
): Sound {
    // "AR" on a shelf of films subtitled in Arabic names the subtitles.
    const own = stated === category.subtitles ? null : stated;
    // The category names the Indian language that the title's IN leaves open.
    const open =
        own === null ||
        (own === INDIAN_LANGUAGES && isIndianLanguage(category.language));
    const shelf = subtitles ? null : category.language;
    return {
        language: open ? shelf : own,
        subtitles: subtitles ?? category.subtitles,
    };
}

function withTrailingSound(
    { language, subtitles }: Sound,
    sound: TrailingSound | null
): Sound {
    switch (sound) {
        case 'dubbed-ar':
            return { language: 'ar', subtitles: null };
        case 'subtitled-ar':
            return {
                language: language === 'ar' ? null : language,
                subtitles: 'ar',
            };
        case 'subtitled-fr':
            return { language: null, subtitles: 'fr' };
        case 'original':
            return { language: null, subtitles: subtitles ?? language };
        default:
            return {
                language,
                subtitles: subtitles === language ? null : subtitles,
            };
    }
}
