import { languageNames } from '@iptvnator/portal/shared/util';

/** Language names for the Library's chips, capitalised ("de" → "German"). */
export function libraryLanguageNames(locale: string): (code: string) => string {
    const names = languageNames(locale);
    return (code) => {
        const name = names(code);
        if (name === code.toUpperCase()) {
            // Not named, also when the locale itself is not usable.
            return name;
        }
        return name.charAt(0).toLocaleUpperCase(locale) + name.slice(1);
    };
}
