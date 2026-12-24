import { TRACK_LANGUAGE_CODES } from '@iptvnator/shared/interfaces';

export interface TrackLanguageOption {
    code: string;
    label: string;
}

/** App locale ids that are not BCP 47 tags, mapped to ones `Intl` knows. */
const INTL_LOCALES: Readonly<Record<string, string>> = {
    ary: 'ar-MA',
    by: 'be',
    zhtw: 'zh-TW',
};

/**
 * The languages of the audio and subtitle selects, named in the UI language
 * and sorted by name. A saved code outside the offered list (a language the
 * player remembered from a stream) is added so the select can show it.
 */
export function trackLanguageOptions(
    uiLanguage: string,
    saved: readonly (string | null | undefined)[]
): TrackLanguageOption[] {
    const locale = INTL_LOCALES[uiLanguage] ?? uiLanguage;
    const names = languageNames(locale);
    const codes = new Set(TRACK_LANGUAGE_CODES);
    for (const code of saved) {
        if (code) {
            codes.add(code);
        }
    }
    return [...codes]
        .map((code) => ({ code, label: languageName(names, code) }))
        .sort((a, b) => a.label.localeCompare(b.label, locale));
}

interface LanguageNames {
    of(code: string): string | undefined;
}

/**
 * `Intl.DisplayNames` is ES2021 and the workspace compiles against an older
 * lib, so it is reached through a narrow shim.
 */
const DisplayNamesCtor = (
    Intl as unknown as {
        DisplayNames?: new (
            locales: string[],
            options: { type: string }
        ) => LanguageNames;
    }
).DisplayNames;

function languageNames(locale: string): LanguageNames | null {
    if (!DisplayNamesCtor) {
        return null;
    }
    try {
        return new DisplayNamesCtor([locale, 'en'], { type: 'language' });
    } catch {
        return null;
    }
}

function languageName(names: LanguageNames | null, code: string): string {
    let name: string | undefined;
    try {
        name = names?.of(code);
    } catch {
        name = undefined;
    }
    if (!name || name === code) {
        return code.toUpperCase();
    }
    return name.charAt(0).toLocaleUpperCase() + name.slice(1);
}
