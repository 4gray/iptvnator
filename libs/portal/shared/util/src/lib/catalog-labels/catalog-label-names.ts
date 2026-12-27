import {
    INDIAN_LANGUAGES,
    MULTI_LANGUAGE,
    NORDIC_LANGUAGES,
} from './catalog-label-vocabulary';

/** App locale ids that are not BCP 47 tags. */
const INTL_LOCALES: Readonly<Record<string, string>> = {
    ary: 'ar-MA',
    by: 'be',
    zhtw: 'zh-TW',
};

/** Groups without an ISO code are named by the app's own translations. */
const GROUP_KEYS: Readonly<Record<string, string>> = {
    [MULTI_LANGUAGE]: 'PORTALS.LABELS.MULTI',
    [NORDIC_LANGUAGES]: 'PORTALS.LABELS.NORDIC',
    [INDIAN_LANGUAGES]: 'PORTALS.LABELS.INDIAN',
};

/** Short forms where the ISO code reads as another country's tag. */
const SHORT_NAMES: Readonly<Record<string, string>> = {
    [MULTI_LANGUAGE]: 'MULTI',
    [NORDIC_LANGUAGES]: 'NORDIC',
    [INDIAN_LANGUAGES]: 'IN',
    uk: 'UA',
    el: 'GR',
    sq: 'AL',
    sv: 'SE',
    da: 'DK',
    cs: 'CZ',
    sh: 'EX-YU',
    ja: 'JP',
    ko: 'KR',
    zh: 'CN',
};

/** `Intl.DisplayNames` is newer than the lib the workspace compiles with. */
const DisplayNamesCtor = (
    Intl as unknown as {
        DisplayNames?: new (
            locales: string[],
            options: { type: string }
        ) => { of(code: string): string | undefined };
    }
).DisplayNames;

/** "DE" for a card, as the providers themselves write it. */
export function catalogLanguageShortName(code: string): string {
    return SHORT_NAMES[code] ?? code.toUpperCase();
}

/** Names languages in the app language; groups through `translate`. */
export function createCatalogLanguageNames(
    uiLanguage: string,
    translate: (key: string) => string
): (code: string) => string {
    const locale = INTL_LOCALES[uiLanguage] ?? uiLanguage;
    let names: { of(code: string): string | undefined } | null = null;
    try {
        names = DisplayNamesCtor
            ? new DisplayNamesCtor([locale, 'en'], { type: 'language' })
            : null;
    } catch {
        names = null;
    }
    return (code) => {
        if (GROUP_KEYS[code]) return translate(GROUP_KEYS[code]);
        const name = names?.of(code);
        return name && name !== code
            ? name.charAt(0).toLocaleUpperCase(locale) + name.slice(1)
            : catalogLanguageShortName(code);
    };
}
