/**
 * Files tag languages with ISO 639-1 or 639-2 codes, and Tizen 5.0 cuts the
 * three-letter ones to two ("tur" arrives as "tu"). The first code is canonical.
 */
const languages: [name: string, ...codes: string[]][] = [
    ['English', 'en', 'eng'],
    ['Türkçe', 'tr', 'tur', 'tu'],
    ['Deutsch', 'de', 'deu', 'ger', 'ge'],
    ['Français', 'fr', 'fra', 'fre'],
    ['Español', 'es', 'spa', 'sp'],
    ['Italiano', 'it', 'ita'],
    ['Português', 'pt', 'por', 'po'],
    ['Русский', 'ru', 'rus'],
    ['العربية', 'ar', 'ara'],
    ['日本語', 'ja', 'jpn', 'jp'],
    ['한국어', 'ko', 'kor'],
];
function known(code: string) {
    const base = code.trim().toLowerCase().split(/[-_]/)[0];
    return languages.find(([, ...codes]) => codes.indexOf(base) >= 0);
}
/** One code per language, so "tur", "tu" and "tr" compare equal. */
export function trackLanguageCode(code: string): string {
    return known(code)?.[1] ?? code.trim().toLowerCase();
}
/** The language in its own words, the bare code when unknown, or nothing. */
export function trackLanguageName(code: string): string {
    const plain = code.trim();
    return (
        known(plain)?.[0] ??
        (plain && plain.toLowerCase() !== 'und' ? plain.toUpperCase() : '')
    );
}
