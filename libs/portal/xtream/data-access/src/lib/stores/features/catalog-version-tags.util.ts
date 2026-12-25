import {
    isKnownLanguageTag,
    PROVIDER_PIPE_CLASS,
} from '@iptvnator/shared/interfaces';

/**
 * What a provider's movie title and category say about language, sound and
 * picture, for telling versions of one film from different releases.
 */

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

/** Tags that name a shelf or a streaming service, not a language. */
const NOT_A_LANGUAGE = new Set(
    'VOD NEW TOP HOT VIP KIDS NF AMZ D+ P+ A+ MAX HBO'.split(' ')
);

const TAG = '[\\p{Lu}\\d+]{1,5}(?:[-\\s][\\p{Lu}\\d+]{1,6}){0,2}';
const LEADING_TAG = new RegExp(
    `^\\s*(?:${PROVIDER_PIPE_CLASS}\\s*(${TAG})\\s*${PROVIDER_PIPE_CLASS}` +
        `|[[(]\\s*(${TAG})\\s*[\\])]` +
        `|(${TAG})\\s*(?:${PROVIDER_PIPE_CLASS}|\\s-|-\\s))`,
    'u'
);
/** "FR: Titel". A colon also follows names ("ORB: Part One"). */
const COLON_TAG = /^\s*([A-Z]{2,3}):\s/;
/** A category may be a bare code: "DE", "DE Filme", "FR I Action". */
const CATEGORY_CODE = /^\P{L}*([A-Z]{2,5})(?!\p{L})/u;
export const BRACKETS = /\[[^\][]*\]|\([^()]*\)|\{[^{}]*\}/g;
export const TRAILING_TAG = /[\s_-]([A-Z]{2,5})$/;
/** More subtitles to choose from do not make another version. */
export const EXTRA_SUBTITLES = /multi[\s-]?subs?/gi;
/**
 * Audio marks that title normalization drops, wherever they stand. A
 * subtitled copy keeps the original sound, so it is not the dubbed one;
 * "[L]" is how Portuguese catalogs mark it.
 */
const AUDIO_MARK =
    /(?<![\p{L}\p{N}])(?:multi|vostfr|vf|vo|dub|dubbed|subs?|subbed|\[l\])(?![\p{L}\p{N}])/giu;
const SUBTITLED_CATEGORY =
    /subtit|subbed|sous-titr|untertitel|legendad|napisy|altyaz|субтитр/i;
export const SUBTITLE_MARKS = new Set(['sub', 'subs', 'subbed', '[l]']);

const INDIA = 'IN';
const INDIAN_LANGUAGES = new Set([
    'HI',
    'TA',
    'TE',
    'ML',
    'PA',
    'BN',
    'KN',
    'MR',
    'GU',
]);

/**
 * Languages and countries that category names spell out. English is missing
 * on purpose: next to an "English 4K" shelf the genre shelves name none.
 */
const CATEGORY_WORDS: ReadonlyMap<string, string> = categoryWords(
    'DE german deutsch germany deutschland,FR french france,' +
        'ES spanish spain,LAT latino,IT italian italy italia,' +
        'PT portuguese portugal,BR brazil brasil,NL dutch netherlands,' +
        'PL polish poland polska,RU russian russia,UA ukrainian ukraine,' +
        'TR turkish turkey turk,GR greek greece,AL albanian albania,' +
        'RO romanian romania,BG bulgarian bulgaria,HU hungarian hungary,' +
        'CZ czech,SK slovak slovakia,SE swedish sweden,NO norwegian norway,' +
        'DK danish denmark,FI finnish finland,EXYU exyu yugoslavia,' +
        'AR arabic arab,IR persian iran farsi,KU kurdish kurdistan,' +
        'IL hebrew israel,HI hindi,TA tamil,TE telugu,' +
        'ML malayalam,PA punjabi,BN bengali,KN kannada,MR marathi,GU gujarati,PK pakistan urdu,JP japanese japan,' +
        'KR korean korea,CN chinese china,TH thai thailand,' +
        'VN vietnamese vietnam,ID indonesian indonesia,PH filipino philippines'
);

function categoryWords(languages: string): Map<string, string> {
    const codes = new Map<string, string>();
    for (const line of languages.split(',')) {
        const [code, ...words] = line.split(' ');
        words.forEach((word) => codes.set(word, code));
    }
    return codes;
}

/** What a category says about the sound of its films. */
export interface CategoryVersionTag {
    readonly language: string;
    readonly subtitled: boolean;
}

/**
 * The language of a tag: "4K-DE" is DE, "ES-DO" is ES, "4K" and "NF" are
 * nothing. An unknown code still counts, since two codes are two shelves.
 */
export function plainTag(raw: string | undefined): string {
    const tag = (raw ?? '').toUpperCase();
    if (TAG_ALIASES[tag]) {
        return TAG_ALIASES[tag];
    }
    const [head = '', ...others] = tag
        .split(/[-\s]+/)
        .filter((part) => !PICTURE_TAG.test(part) && !NOT_A_LANGUAGE.has(part))
        .map((part): string => TAG_ALIASES[part] ?? part);
    // "IN-TU" and "IN-MM" are languages of India in codes of their own.
    return head === INDIA
        ? [head, ...others].join('-')
        : [head, ...others.filter(isKnownLanguageTag)].join('-');
}

export function leadingTag(value: string): string | undefined {
    const match = LEADING_TAG.exec(value);
    const tag = match?.[1] ?? match?.[2] ?? match?.[3];
    const beforeColon = tag ? undefined : COLON_TAG.exec(value)?.[1];
    return beforeColon && isKnownLanguageTag(beforeColon) ? beforeColon : tag;
}

export function categoryVersionTag(
    name: string | null | undefined
): CategoryVersionTag {
    const text = name ?? '';
    const code = CATEGORY_CODE.exec(text)?.[1];
    const word =
        (text.toLowerCase().match(/\p{L}+/gu) ?? [])
            .map((part) => CATEGORY_WORDS.get(part))
            .find(Boolean) ?? '';
    const tag =
        plainTag(leadingTag(text)) ||
        (code && isKnownLanguageTag(TAG_ALIASES[code] ?? code)
            ? plainTag(code)
            : '');
    const language = tag || word || (/\bindian?\b/i.test(text) ? INDIA : '');
    return {
        // "IN | Tamil": the country alone would join nine languages.
        language:
            language === INDIA && INDIAN_LANGUAGES.has(word)
                ? `${INDIA}-${word}`
                : language,
        subtitled: SUBTITLED_CATEGORY.test(text),
    };
}

export function bracketWords(title: string): string[] {
    const words: string[] = [];
    for (const bracket of title.match(BRACKETS) ?? []) {
        const text = bracket.slice(1, -1).replace(BITRATE, ' ');
        // Whole text first: "EX-YU" is one tag with a dash inside.
        const tag = TAG_ALIASES[text.trim().toUpperCase()];
        words.push(...(tag ? [tag] : text.split(/[\s,/|&]+/)));
    }
    return words
        .filter((word) => word && !PICTURE_TAG.test(word))
        .map((word) => TAG_ALIASES[word.toUpperCase()] ?? word);
}

/** Sound of a copy as stated by its title and category. */
export function audioMarks(
    title: string,
    category: CategoryVersionTag
): string {
    const marks = (title.match(AUDIO_MARK) ?? []).map((mark) => {
        const lower = mark.toLowerCase();
        return SUBTITLE_MARKS.has(lower) ? 'sub' : lower;
    });
    if (category.subtitled) {
        marks.push('sub');
    }
    return [...new Set(marks)].sort().join(' ');
}
