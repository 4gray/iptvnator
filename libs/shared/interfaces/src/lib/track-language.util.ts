/**
 * Language matching for audio and subtitle tracks. Engines report a track's
 * language in whatever form the stream carries: ISO 639-1 (`en`), either
 * ISO 639-2 code (`ger` / `deu`), or a BCP 47 tag (`pt-BR`). Everything is
 * folded to a lowercase ISO 639-1 code where one exists.
 */

/** ISO 639-2 (bibliographic and terminologic) to ISO 639-1. */
const ISO_639_2_TO_1: Readonly<Record<string, string>> = {
    ara: 'ar',
    bel: 'be',
    bul: 'bg',
    ces: 'cs',
    cze: 'cs',
    chi: 'zh',
    zho: 'zh',
    dan: 'da',
    deu: 'de',
    ger: 'de',
    dut: 'nl',
    nld: 'nl',
    ell: 'el',
    gre: 'el',
    eng: 'en',
    est: 'et',
    fas: 'fa',
    per: 'fa',
    fin: 'fi',
    fra: 'fr',
    fre: 'fr',
    heb: 'he',
    hin: 'hi',
    hrv: 'hr',
    hun: 'hu',
    ind: 'id',
    ita: 'it',
    jpn: 'ja',
    kor: 'ko',
    lav: 'lv',
    lit: 'lt',
    nob: 'no',
    nor: 'no',
    pol: 'pl',
    por: 'pt',
    ron: 'ro',
    rum: 'ro',
    rus: 'ru',
    slk: 'sk',
    slo: 'sk',
    slv: 'sl',
    spa: 'es',
    srp: 'sr',
    swe: 'sv',
    tha: 'th',
    tur: 'tr',
    ukr: 'uk',
    vie: 'vi',
};

/** The languages Settings offers, as ISO 639-1 codes. */
export const TRACK_LANGUAGE_CODES: readonly string[] = [
    ...new Set(Object.values(ISO_639_2_TO_1)),
].sort();

/** Codes that say "no language": undetermined, multiple, not applicable. */
const NO_LANGUAGE = new Set(['und', 'mul', 'zxx', 'mis', 'unknown']);

/**
 * The comparable code of a track language, or null when the track names
 * none. A code outside the table is canonicalised by the runtime; one with
 * no two-letter form is kept as it is, so two tracks in that language still
 * match each other.
 */
export function normalizeTrackLanguage(
    raw: string | null | undefined
): string | null {
    const primary = raw?.trim().toLowerCase().split(/[-_]/)[0] ?? '';
    if (!/^[a-z]{2,3}$/.test(primary) || NO_LANGUAGE.has(primary)) {
        return null;
    }
    return ISO_639_2_TO_1[primary] ?? canonicalLanguage(primary);
}

/**
 * `Intl.Locale` is newer than the lib this workspace compiles against, so
 * it is reached through a narrow shim.
 */
const LocaleCtor = (
    Intl as unknown as {
        Locale?: new (tag: string) => { language?: string };
    }
).Locale;

/**
 * The canonical form of a code outside the table: `Intl.Locale` folds every
 * ISO 639-2 code that has a two-letter form (`kat` and `geo` to `ka`).
 */
function canonicalLanguage(code: string): string {
    try {
        return (LocaleCtor && new LocaleCtor(code).language) || code;
    } catch {
        return code;
    }
}

export interface LanguageTrack {
    id: number;
    selected: boolean;
    language?: string | null;
}

/**
 * The track to switch to for a preferred language: the first one in that
 * language, or null when the selected track already is, no track is, or no
 * language is preferred.
 */
export function preferredLanguageTrackId(
    tracks: readonly LanguageTrack[],
    preferredLanguage: string | null | undefined
): number | null {
    const preferred = normalizeTrackLanguage(preferredLanguage);
    if (!preferred) {
        return null;
    }
    const matches = tracks.filter(
        (track) => normalizeTrackLanguage(track.language) === preferred
    );
    if (matches.length === 0 || matches.some((track) => track.selected)) {
        return null;
    }
    return matches[0].id;
}
