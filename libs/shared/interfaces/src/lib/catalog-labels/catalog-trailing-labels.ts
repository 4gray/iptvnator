import {
    CATEGORY_WORDS,
    LANGUAGE_TAGS,
    SERVICE_TAGS,
} from './catalog-label-vocabulary';
import { withoutTrailingQuality } from './catalog-quality-label';

/** What the end of a title says about its sound and subtitles. */
export type TrailingSound =
    /** The original sound with subtitles in the stated language. */
    'original' | 'subtitled-fr' | 'subtitled-ar' | 'dubbed-ar';

export interface TrailingLabels {
    readonly title: string;
    readonly language: string | null;
    readonly year: number | null;
    readonly sound: TrailingSound | null;
}

const LANGUAGE = /\s*[[(]\s*([A-Z]{2,5})\s*[\])]\s*$/;
/** "[Hindi]", "(German)", "[Eng Sub]". */
const LANGUAGE_WORD = /\s*[[(]\s*(\p{L}{3,10})(\s+subs?)?\s*[\])]\s*$/iu;
/** "The Office (US)" names the version of the show, not a dub. */
const COUNTRY_VERSIONS = new Set(['US', 'USA', 'UK', 'AU', 'NZ', 'GB']);
const COUNTRY_MARK = /\s*\([A-Z]{2}\)\s*$/;
const YEAR = /\s*[[(]\s*((?:19|20)\d{2})\s*[\])][\s.]*$/;
/** "Name - 2021"; a name's own number ("Ward 2049") has no dash. */
const DASHED_YEAR = /\s+-\s*((?:19|20)\d{2})\s*$/;
/** "Name (2024) DE NEU": bare words count only behind a bracketed year. */
const BEHIND_YEAR = /([[(](?:19|20)\d{2}[\])])\s+(\p{Lu}[\p{Lu}\s]{1,14})$/u;
const MANY_LANGUAGES =
    /[\s_-]+[[(]?multi[\s-]?(?:subs?|audio|lang\w*)(?:[\s-]?audio)?[\])]?\s*$/i;

const SOUND_MARKS: readonly (readonly [RegExp, TrailingSound])[] = [
    [/[\s_-]+[[(]?vostfr[\])]?\s*$/i, 'subtitled-fr'],
    [
        /[\s_-]+(?:[[(]?(?:legendado|subbed)[\])]?|[[(](?:l|subs?|omu|ov)[\])])\s*$/i,
        'original',
    ],
    [/[\s_-]*[[(]?مدبلج[ةه]?[\])]?\s*$/, 'dubbed-ar'],
    [/[\s_-]*[[(]?مترجم[ةه]?[\])]?\s*$/, 'subtitled-ar'],
];

/** Every pass takes labels off the end until none is left. */
const MAX_PASSES = 5;

export function hasCountryMark(title: string): boolean {
    return /\((?:US|GB)\)\s*$/.test(title);
}

/**
 * Takes known labels off the end, in whatever order they stand.
 *
 * `marksCountries`: the source writes the country a show is from behind every
 * name, so "(KR)" there says nothing about the sound.
 */
export function readTrailingLabels(
    raw: string,
    marksCountries: boolean
): TrailingLabels {
    const found: Found = {
        title: raw,
        language: null,
        year: null,
        sound: null,
    };
    for (let pass = 0; pass < MAX_PASSES; pass++) {
        const before = found.title;
        found.title = withoutTrailingQuality(before).replace(
            MANY_LANGUAGES,
            ''
        );
        takeSound(found);
        takeWordsBehindYear(found);
        if (marksCountries) {
            found.title = found.title.replace(COUNTRY_MARK, '');
        } else {
            takeLanguageTag(found);
        }
        takeLanguageWord(found);
        takeYear(found);
        if (found.title === before) break;
    }
    return found;
}

type Found = { -readonly [Key in keyof TrailingLabels]: TrailingLabels[Key] };

function takeSound(found: Found): void {
    for (const [mark, meaning] of SOUND_MARKS) {
        if (!mark.test(found.title)) continue;
        found.sound ??= meaning;
        found.title = found.title.replace(mark, '');
    }
}

function takeWordsBehindYear(found: Found): void {
    const words = BEHIND_YEAR.exec(found.title)?.[2].trim().split(/\s+/);
    if (!words?.every(isLabelWord)) return;
    const tag = words.find((word) => LANGUAGE_TAGS.has(word));
    if (tag) found.language ??= LANGUAGE_TAGS.get(tag) ?? null;
    if (words.includes('SUB')) found.sound ??= 'original';
    found.title = found.title.replace(BEHIND_YEAR, '$1');
}

function takeLanguageTag(found: Found): void {
    const tag = LANGUAGE.exec(found.title)?.[1];
    if (!tag || COUNTRY_VERSIONS.has(tag) || found.language !== null) return;
    const meaning = LANGUAGE_TAGS.get(tag);
    if (!meaning) return;
    found.language = meaning;
    found.title = found.title.replace(LANGUAGE, '');
}

function takeLanguageWord(found: Found): void {
    const word = LANGUAGE_WORD.exec(found.title);
    const spelled = word && languageOfWord(word[1], !!word[2]);
    if (!spelled) return;
    found.language ??= spelled;
    if (word[2]) found.sound ??= 'original';
    found.title = found.title.replace(LANGUAGE_WORD, '');
}

function takeYear(found: Found): void {
    const pattern = YEAR.test(found.title) ? YEAR : DASHED_YEAR;
    const stated = pattern.exec(found.title)?.[1];
    if (!stated || found.year !== null) return;
    found.year = Number(stated);
    found.title = found.title.replace(pattern, '');
}

function isLabelWord(word: string): boolean {
    return word === 'SUB' || SERVICE_TAGS.has(word) || LANGUAGE_TAGS.has(word);
}

/** Three letters name a language only next to "sub": a "(Fin)" is an end. */
function languageOfWord(word: string, subtitles: boolean): string | null {
    const known = CATEGORY_WORDS.get(word.toLowerCase());
    if (known) return known;
    return subtitles ? (LANGUAGE_TAGS.get(word.toUpperCase()) ?? null) : null;
}
