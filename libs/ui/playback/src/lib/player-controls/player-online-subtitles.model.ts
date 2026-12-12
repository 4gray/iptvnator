import type { OnlineSubtitleResult } from '@iptvnator/shared/interfaces';

export type PlayerOnlineSubtitle = OnlineSubtitleResult;

/** A subtitle language the search offers, by OpenSubtitles code. */
export interface PlayerOnlineSubtitleLanguage {
    code: string;
    label: string;
}

/**
 * Engine side of the "Search OpenSubtitles" action. The controls only render
 * what it returns; the adapter supplies the query defaults from the playing
 * item and loads the chosen file into its engine.
 */
export interface PlayerOnlineSubtitlesSource {
    /** Title of the playing item, cleaned for a subtitle search. */
    defaultQuery(): string;
    /** Last used language, else the one matching the app language. */
    defaultLanguage(): string;
    search(query: string, language: string): Promise<PlayerOnlineSubtitle[]>;
    /** Downloads the result and loads it into the player. */
    load(subtitle: PlayerOnlineSubtitle): Promise<boolean>;
}

/** OpenSubtitles language codes (ISO 639-2/B) the picker offers. */
export const ONLINE_SUBTITLE_LANGUAGES: readonly PlayerOnlineSubtitleLanguage[] =
    [
        { code: 'eng', label: 'English' },
        { code: 'tur', label: 'Türkçe' },
        { code: 'ger', label: 'Deutsch' },
        { code: 'fre', label: 'Français' },
        { code: 'spa', label: 'Español' },
        { code: 'ita', label: 'Italiano' },
        { code: 'dut', label: 'Nederlands' },
        { code: 'pol', label: 'Polski' },
        { code: 'por', label: 'Português' },
        { code: 'pob', label: 'Português (BR)' },
        { code: 'rus', label: 'Русский' },
        { code: 'ukr', label: 'Українська' },
        { code: 'ara', label: 'العربية' },
        { code: 'ell', label: 'Ελληνικά' },
        { code: 'hun', label: 'Magyar' },
        { code: 'jpn', label: '日本語' },
        { code: 'kor', label: '한국어' },
        { code: 'chi', label: '中文' },
    ];

const APP_LANGUAGE_TO_SUBTITLE: Record<string, string> = {
    en: 'eng',
    tr: 'tur',
    de: 'ger',
    fr: 'fre',
    es: 'spa',
    it: 'ita',
    nl: 'dut',
    pl: 'pol',
    'pt-pt': 'por',
    'pt-br': 'pob',
    ru: 'rus',
    uk: 'ukr',
    ar: 'ara',
    ary: 'ara',
    el: 'ell',
    hu: 'hun',
    ja: 'jpn',
    ko: 'kor',
    zh: 'chi',
    zhtw: 'chi',
};

export function subtitleLanguageForAppLanguage(
    appLanguage: string | null | undefined
): string {
    const key = (appLanguage ?? '').toLowerCase();
    return (
        APP_LANGUAGE_TO_SUBTITLE[key] ??
        APP_LANGUAGE_TO_SUBTITLE[key.split('-')[0]] ??
        'eng'
    );
}

/**
 * Turns a catalog title into a search query: drops provider prefixes
 * (`EN: `, `4K | `), bracketed tags (`|4K|`, `[MULTI]`) and the year, which
 * is returned separately for ranking.
 */
export function parseSubtitleQuery(title: string): {
    query: string;
    year: number | null;
} {
    let text = (title ?? '').trim();
    text = text.replace(/\|[^|]*\|/g, ' ');
    text = text.replace(/\[[^\]]*\]/g, ' ');
    text = text.replace(/^(?:[A-Z0-9]{2,4}\s*[:|-]\s*)+/, '');
    const yearMatch = text.match(/[([]?\b(19\d{2}|20\d{2})\b[)\]]?/);
    const year = yearMatch ? Number(yearMatch[1]) : null;
    if (yearMatch) {
        text = text.replace(yearMatch[0], ' ');
    }
    text = text
        .replace(/\b(?:4K|UHD|FHD|HD|SD|HDR|1080p|720p|2160p)\b/gi, ' ')
        .replace(/[*_|]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
    return { query: text, year };
}
