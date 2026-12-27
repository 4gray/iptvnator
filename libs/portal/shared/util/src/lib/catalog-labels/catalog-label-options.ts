import { INDIAN_PARTS, LANGUAGE_TAGS } from './catalog-label-vocabulary';

/** What the chosen languages fall back to while none are chosen. */
export interface CatalogLabelLanguageDefaults {
    readonly uiLanguage: string | null | undefined;
    readonly audioLanguage: string | null | undefined;
}

/** App locale ids that name a language in another way than ISO 639-1. */
const LANGUAGE_OF_LOCALE: Readonly<Record<string, string>> = {
    ary: 'ar',
    by: 'be',
    zhtw: 'zh',
};

/**
 * "My languages", the preferred one first: the chosen ones, or else the app
 * language, the preferred audio language and English.
 */
export function resolveCatalogLabelLanguages(
    chosen: readonly string[],
    { uiLanguage, audioLanguage }: CatalogLabelLanguageDefaults
): string[] {
    if (chosen.length) return Array.from(new Set(chosen));
    const ui = uiLanguage?.toLowerCase() ?? '';
    return Array.from(
        new Set(
            [
                LANGUAGE_OF_LOCALE[ui] ?? ui.split('-')[0],
                audioLanguage,
                'en',
            ].filter((code): code is string => !!code)
        )
    );
}

/** Languages to offer for "My languages", named and sorted by name. */
export function catalogLabelLanguageOptions(
    nameOf: (code: string) => string
): { code: string; name: string }[] {
    const codes = new Set([
        ...Array.from(LANGUAGE_TAGS.values()),
        ...Array.from(INDIAN_PARTS.values()),
    ]);
    return Array.from(codes, (code) => ({ code, name: nameOf(code) })).sort(
        (a, b) => a.name.localeCompare(b.name)
    );
}
