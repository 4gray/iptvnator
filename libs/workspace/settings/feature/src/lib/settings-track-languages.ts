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
 * and sorted by name.
 */
export function trackLanguageOptions(
    uiLanguage: string
): TrackLanguageOption[] {
    const locale = INTL_LOCALES[uiLanguage] ?? uiLanguage;
    const names = languageNames(locale);
    return TRACK_LANGUAGE_CODES.map((code) => ({
        code,
        label: languageName(names, code),
    })).sort((a, b) => a.label.localeCompare(b.label, locale));
}

/**
 * The option for a saved code outside the offered list (a language the
 * player remembered from a stream), or null when the list has it or nothing
 * is saved.
 */
export function unlistedTrackLanguageOption(
    uiLanguage: string,
    code: string
): TrackLanguageOption | null {
    if (!code || TRACK_LANGUAGE_CODES.includes(code)) {
        return null;
    }
    const locale = INTL_LOCALES[uiLanguage] ?? uiLanguage;
    return { code, label: languageName(languageNames(locale), code) };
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
