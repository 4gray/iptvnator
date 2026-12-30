import {
    AMBIGUOUS_TAGS,
    CATEGORY_SHELVES,
    CATEGORY_WORDS,
    isIndianLanguage,
    LANGUAGE_TAGS,
    MULTI_LANGUAGE,
} from './catalog-label-vocabulary';
import type { CatalogQuality } from './catalog-label.model';
import { readQuality } from './catalog-quality-label';

/** What a category name says about every title in it. */
export interface CategoryLabels {
    readonly language: string | null;
    readonly subtitles: string | null;
    readonly quality: CatalogQuality | null;
    /**
     * The language comes from a tag that has other meanings too, so it is no
     * evidence for what the same tag means in a title.
     */
    readonly ambiguous: boolean;
}

export const NO_CATEGORY_LABELS: CategoryLabels = {
    language: null,
    subtitles: null,
    quality: null,
    ambiguous: false,
};

/** "Dubbed" and "translated"/"foreign"/"Asian" on the shelves of Arabic viewers. */
const ARABIC_DUBBED = /مدبلج/;
const ARABIC_SUBTITLED = /مترجم|[أا]جنبي|[أاآ]سيو/;
/** Subtitled, not dubbed. */
const SUBTITLED =
    /subtit|subbed|sous-titr|vostfr|untertitel|legendad|napisy|altyaz|субтитр/i;
/** "(MULTI-SUBS)" offers more subtitles and says nothing about the sound. */
const MANY_SUBTITLES = /multi[\s-]?sub\p{L}*/giu;

export function readCategoryLabels(
    name: string | null | undefined
): CategoryLabels {
    const text = (name ?? '').replace(MANY_SUBTITLES, ' ');
    const code = categoryCode(text);
    const word = (text.toLowerCase().match(/[\p{L}\p{M}]+/gu) ?? [])
        .map((part) => CATEGORY_WORDS.get(part))
        .find(Boolean);
    const coded = code
        ? (LANGUAGE_TAGS.get(code) ?? defaultMeaning(code))
        : null;
    const language = word ?? coded ?? multiLanguage(text);
    // "AR | FRENCH", "AR - Indian movies": films of another country on the
    // shelf of Arabic viewers, so Arabic is the subtitle language.
    const foreign = coded === 'ar' && language !== 'ar';
    // "IN | TELUGU" is one shelf, not a foreign one.
    const labels = {
        quality: readQuality(text),
        ambiguous: !word && !!code && AMBIGUOUS_TAGS.has(code),
    };
    if (ARABIC_SUBTITLED.test(text)) {
        return {
            ...labels,
            language: language === 'ar' ? null : language,
            subtitles: 'ar',
        };
    }
    if (ARABIC_DUBBED.test(text)) {
        return { ...labels, language: 'ar', subtitles: null };
    }
    if (foreign) return { ...labels, language, subtitles: 'ar' };
    if (SUBTITLED.test(text) && language && !isIndianLanguage(language)) {
        return { ...labels, language: null, subtitles: language };
    }
    return { ...labels, language, subtitles: null };
}

/** The first tag that is not a shelf: DE in "VOD | DE - HORROR". */
function categoryCode(text: string): string | null {
    const parts = text
        .split(/[^\p{L}\p{N}+-]+|\s-\s/u)
        .filter((part) => part !== '' && part !== '-');
    for (const part of parts) {
        if (LANGUAGE_TAGS.has(part) || AMBIGUOUS_TAGS.has(part)) return part;
        const head = part.split('-')[0];
        if (part.includes('-') && LANGUAGE_TAGS.has(head)) return head;
        if (!CATEGORY_SHELVES.has(part.toUpperCase())) return null;
    }
    return null;
}

function defaultMeaning(code: string): string | null {
    const meaning = AMBIGUOUS_TAGS.get(code)?.[0];
    return meaning && meaning !== '?' ? meaning : null;
}

function multiLanguage(text: string): string | null {
    return /(?<![\p{L}\p{N}])multi(?:[\s-]?(?:lang|audio)\p{L}*)?(?![\p{L}\p{N}])/iu.test(
        text
    )
        ? MULTI_LANGUAGE
        : null;
}
