import {
    Channel,
    createRandomId,
    isRemoteEpgSourceUrl,
    ParsedPlaylist,
    ParsedPlaylistItem,
    Playlist,
} from '@iptvnator/shared/interfaces';
import {
    applyM3uHeaderCatchup,
    extractM3uHeaderCatchup,
    type M3uHeaderCatchup,
} from './header-catchup.util';
import { extractDrmFromRaw } from './kodiprop.utils';

/**
 * Returns last segment (part after last slash "/") of the given URL
 * @param value URL as string
 */
export const getFilenameFromUrl = (value: string): string => {
    if (value && value.length > 1) {
        return value.substring(value.lastIndexOf('/') + 1);
    }
    return 'Untitled playlist';
};

const M3U_EPG_HEADER_ATTRS = ['x-tvg-url', 'url-tvg', 'tvg-url'] as const;
// Header-declared sources are provider-controlled input. Only remote links
// are harvested: a `file:` URL here would let a downloaded playlist point the
// EPG importer at a file on the user's disk. Local XMLTV files are supported,
// but only when the user types the path in Settings or the playlist dialog.
const M3U_EPG_URL_PATTERN = /\bhttps?:\/\/[^\s,"']+/gi;
export const M3U_AUTO_IMPORT_EPG_URL_LIMIT = 5;
export const M3U_RECOMMENDED_EPG_URL_LIMIT = 12;

export interface M3uEpgUrlSelection {
    detectedEpgUrls: string[];
    enabledEpgUrls: string[];
}

export interface PlaylistEpgSourceStateInput {
    autoImportEpg?: boolean;
    detectedEpgUrls?: string[];
    enabledEpgUrls?: string[];
    manualEpgUrls?: string[];
    disabledEpgUrls?: string[];
}

export interface PlaylistEpgSourceState {
    detectedEpgUrls: string[];
    epgUrls: string[];
    manualEpgUrls: string[];
    disabledEpgUrls: string[];
}

export function normalizeEpgUrls(
    urls: readonly string[] | undefined
): string[] {
    return Array.from(
        new Set(
            (urls ?? [])
                .map((url) => url.trim())
                .filter((url) => url.length > 0)
        )
    );
}

export function resolvePlaylistEpgSourceState(
    input: PlaylistEpgSourceStateInput
): PlaylistEpgSourceState {
    const manualEpgUrls = normalizeEpgUrls(input.manualEpgUrls);
    const manualSet = new Set(manualEpgUrls);
    // Versions before local-file support stored whatever the M3U header
    // declared, `file://` included. Header-declared entries are provider
    // input, so a stored non-remote one is dropped unless the user also added
    // it by hand — only hand-added sources may point at a local file.
    const detectedEpgUrls = normalizeEpgUrls(input.detectedEpgUrls).filter(
        isRemoteEpgSourceUrl
    );
    const disabledEpgUrls = normalizeEpgUrls(input.disabledEpgUrls);
    const disabledSet = new Set(disabledEpgUrls);
    const epgUrls = normalizeEpgUrls([
        ...normalizeEpgUrls(input.enabledEpgUrls),
        ...manualEpgUrls,
    ]).filter(
        (url) =>
            !disabledSet.has(url) &&
            (input.autoImportEpg !== false || manualSet.has(url)) &&
            (isRemoteEpgSourceUrl(url) || manualSet.has(url))
    );

    return {
        detectedEpgUrls,
        epgUrls,
        manualEpgUrls,
        disabledEpgUrls,
    };
}

/**
 * Playlist-scoped URLs worth fetching: not already configured globally, and
 * never a stored non-remote entry unless it is in `manualEpgUrls` (see
 * `resolvePlaylistEpgSourceState` for why legacy header values are dropped).
 */
export function filterPlaylistEpgUrlsForFetch(
    playlistEpgUrls: readonly string[] | undefined,
    globalEpgUrls: readonly string[] | undefined,
    manualEpgUrls: readonly string[] | undefined = []
): string[] {
    const globalUrlSet = new Set(normalizeEpgUrls(globalEpgUrls));
    const manualSet = new Set(normalizeEpgUrls(manualEpgUrls));
    return normalizeEpgUrls(playlistEpgUrls).filter(
        (url) =>
            !globalUrlSet.has(url) &&
            (isRemoteEpgSourceUrl(url) || manualSet.has(url))
    );
}

export function extractM3uEpgUrls(
    playlist: Pick<ParsedPlaylist, 'header'> | null | undefined
): string[] {
    const header = playlist?.header;
    if (!header) {
        return [];
    }

    const candidates: Array<string | undefined> = [];
    for (const attr of M3U_EPG_HEADER_ATTRS) {
        candidates.push(header.attrs?.[attr]);
        candidates.push(extractHeaderAttributeFromRaw(header.raw, attr));
    }

    const urls: string[] = [];
    for (const candidate of candidates) {
        urls.push(...extractUrlsFromHeaderValue(candidate));
    }

    return Array.from(new Set(urls));
}

export function resolveM3uEpgUrlSelection(
    playlist: Pick<ParsedPlaylist, 'header' | 'items'> | null | undefined
): M3uEpgUrlSelection {
    const detectedEpgUrls = extractM3uEpgUrls(playlist);
    if (detectedEpgUrls.length <= M3U_AUTO_IMPORT_EPG_URL_LIMIT) {
        return selectM3uEpgUrls(detectedEpgUrls);
    }

    const hints = createM3uEpgRegionHints();
    for (const item of playlist?.items ?? []) {
        addM3uEpgRegionHints(hints, item);
    }
    return selectM3uEpgUrls(detectedEpgUrls, hints);
}

/** Item hints that pick recommended EPG sources, collected one item at a time. */
export interface M3uEpgRegionHints {
    readonly countries: Set<string>;
    readonly languages: Set<string>;
}

export function createM3uEpgRegionHints(): M3uEpgRegionHints {
    return { countries: new Set<string>(), languages: new Set<string>() };
}

export function addM3uEpgRegionHints(
    hints: M3uEpgRegionHints,
    item: Pick<ParsedPlaylistItem, 'raw' | 'tvg'>
): void {
    addDelimitedCodes(
        hints.countries,
        extractExtinfAttribute(item.raw, 'tvg-country')
    );
    addDelimitedCodes(hints.countries, extractCountrySuffix(item.tvg?.id));

    const languageCode = normalizeLanguageCode(
        extractExtinfAttribute(item.raw, 'tvg-language')
    );
    if (languageCode) {
        hints.languages.add(languageCode);
    }
}

/**
 * The selection {@link resolveM3uEpgUrlSelection} makes from header sources.
 * `hints` must cover every item when more than
 * {@link M3U_AUTO_IMPORT_EPG_URL_LIMIT} sources are declared, and is unused
 * otherwise, so a playlist read in parts only collects them in that case.
 */
export function selectM3uEpgUrls(
    detectedEpgUrls: string[],
    hints: M3uEpgRegionHints = createM3uEpgRegionHints()
): M3uEpgUrlSelection {
    if (detectedEpgUrls.length <= M3U_AUTO_IMPORT_EPG_URL_LIMIT) {
        return {
            detectedEpgUrls,
            enabledEpgUrls: detectedEpgUrls,
        };
    }

    const recommendedEpgUrls = selectRecommendedEpgUrls(detectedEpgUrls, hints);

    return {
        detectedEpgUrls,
        enabledEpgUrls:
            recommendedEpgUrls.length > 0
                ? recommendedEpgUrls
                : detectedEpgUrls.slice(0, M3U_AUTO_IMPORT_EPG_URL_LIMIT),
    };
}

/** A new playlist object's EPG fields for its source selection. */
export function playlistEpgFields(
    selection: M3uEpgUrlSelection
): Pick<Playlist, 'epgUrls' | 'detectedEpgUrls'> {
    const epgSourceState = resolvePlaylistEpgSourceState(selection);
    return {
        ...(epgSourceState.epgUrls.length > 0
            ? { epgUrls: epgSourceState.epgUrls }
            : {}),
        ...(epgSourceState.detectedEpgUrls.length > 0
            ? { detectedEpgUrls: epgSourceState.detectedEpgUrls }
            : {}),
    };
}

function extractHeaderAttributeFromRaw(
    raw: string | undefined,
    attr: string
): string | undefined {
    if (!raw) {
        return undefined;
    }

    const match = raw.match(
        new RegExp(`\\b${attr}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s]+))`, 'i')
    );

    return match?.[2] ?? match?.[3] ?? match?.[4];
}

function extractUrlsFromHeaderValue(value: string | undefined): string[] {
    if (!value) {
        return [];
    }

    const urls: string[] = [];
    const pattern = new RegExp(M3U_EPG_URL_PATTERN);
    let match: RegExpExecArray | null;

    while ((match = pattern.exec(value)) !== null) {
        const url = match[0].trim();
        if (url.length > 0) {
            urls.push(url);
        }
    }

    return urls;
}

function selectRecommendedEpgUrls(
    urls: string[],
    hints: M3uEpgRegionHints
): string[] {
    const recommendations: string[] = [];

    for (const url of urls) {
        const guideCodes = extractEpgGuideCodes(url);
        const matchesCountry =
            guideCodes.country !== undefined &&
            hints.countries.has(guideCodes.country);
        const matchesLanguageWithoutCountry =
            hints.countries.size === 0 &&
            guideCodes.language !== undefined &&
            hints.languages.has(guideCodes.language);

        if (matchesCountry || matchesLanguageWithoutCountry) {
            recommendations.push(url);
        }

        if (recommendations.length >= M3U_RECOMMENDED_EPG_URL_LIMIT) {
            break;
        }
    }

    return recommendations;
}

function extractExtinfAttribute(
    raw: string | undefined,
    attr: string
): string | undefined {
    if (!raw) {
        return undefined;
    }

    const match = raw.match(
        new RegExp(`\\b${attr}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s,]+))`, 'i')
    );

    return match?.[2] ?? match?.[3] ?? match?.[4];
}

function addDelimitedCodes(target: Set<string>, value: string | undefined) {
    if (!value) {
        return;
    }

    for (const token of value.split(/[;,\s]+/)) {
        const code = normalizeRegionCode(token);
        if (code) {
            target.add(code);
        }
    }
}

function normalizeRegionCode(value: string | undefined): string | undefined {
    const normalized = value?.trim().toLowerCase();
    return normalized && /^[a-z]{2}$/.test(normalized) ? normalized : undefined;
}

function normalizeLanguageCode(value: string | undefined): string | undefined {
    const normalized = value?.trim().toLowerCase();
    if (!normalized) {
        return undefined;
    }

    const languageByName: Record<string, string> = {
        arabic: 'ar',
        english: 'en',
        french: 'fr',
        german: 'de',
        italian: 'it',
        polish: 'pl',
        portuguese: 'pt',
        russian: 'ru',
        spanish: 'es',
        turkish: 'tr',
        ukrainian: 'uk',
    };

    return normalizeRegionCode(normalized) ?? languageByName[normalized];
}

function extractCountrySuffix(value: string | undefined): string | undefined {
    const normalized = value?.trim().toLowerCase();
    if (!normalized) {
        return undefined;
    }

    const match = normalized.match(/\.([a-z]{2})$/);
    return match?.[1];
}

function extractEpgGuideCodes(url: string): {
    country?: string;
    language?: string;
} {
    let path = '';

    try {
        path = new URL(url).pathname;
    } catch {
        path = url;
    }

    const segments = path
        .split('/')
        .map((segment) => segment.trim().toLowerCase())
        .filter((segment) => segment.length > 0);
    const guidesIndex = segments.indexOf('guides');
    const guideSegment =
        guidesIndex >= 0 ? segments[guidesIndex + 1] : undefined;

    if (!guideSegment) {
        return {};
    }

    const [country, language] = guideSegment.split('-');

    return {
        country: normalizeRegionCode(country),
        language: normalizeRegionCode(language),
    };
}

/**
 * Creates a playlist object
 * @param name name of the playlist
 * @param playlist playlist to save
 * @param urlOrPath absolute fs path or url of the playlist
 * @param uploadType upload type - by file or via an url
 */
export const createPlaylistObject = (
    name: string,
    playlist: ParsedPlaylist,
    urlOrPath?: string,
    uploadType?: 'URL' | 'FILE' | 'TEXT'
): Playlist => {
    const headerCatchup = extractM3uHeaderCatchup(playlist.header?.raw);
    return {
        _id: createRandomId(),
        filename: name,
        title: name,
        count: playlist.items.length,
        playlist: {
            ...playlist,
            items: playlist.items.map((item: ParsedPlaylistItem) =>
                createPlaylistItem(item, createRandomId(), headerCatchup)
            ),
        },
        importDate: new Date().toISOString(),
        lastUsage: new Date().toISOString(),
        favorites: [],
        autoRefresh: false,
        ...playlistEpgFields(resolveM3uEpgUrlSelection(playlist)),
        ...(uploadType === 'URL' ? { url: urlOrPath } : {}),
        ...(uploadType === 'FILE' ? { filePath: urlOrPath } : {}),
    };
};

/** A parsed item as a playlist stores it: with its id, inherited header catch-up, and any KODIPROP DRM. */
export function createPlaylistItem(
    item: ParsedPlaylistItem,
    id: string,
    headerCatchup?: M3uHeaderCatchup
) {
    const normalized = applyM3uHeaderCatchup(item, headerCatchup);
    const drm = extractDrmFromRaw(normalized.raw);
    return {
        ...normalized,
        id,
        ...(drm ? { drm } : {}),
    };
}

/**
 * Extract the file extension from a URL, ignoring query strings and fragments.
 *
 * Returns `undefined` when no real extension is found — e.g. for IPTV proxy
 * URLs like `https://proxy.example.com/ace/getstream?infohash=abc` where the
 * path segment has no dot-separated extension.
 */
export const getExtensionFromUrl = (url: string): string | undefined => {
    const path = url.split(/[#?]/)[0];
    const lastSegment = path.split('/').pop() || '';
    const dotIndex = lastSegment.lastIndexOf('.');
    if (dotIndex < 1) return undefined;
    const ext = lastSegment.slice(dotIndex + 1).trim();
    return ext || undefined;
};

export const getStreamExtensionFromUrl = (url: string): string | undefined => {
    return getExtensionFromUrlQuery(url) ?? getExtensionFromUrl(url);
};

const getExtensionFromUrlQuery = (url: string): string | undefined => {
    try {
        const parsedUrl = new URL(url, 'http://iptvnator.local');
        return normalizeExtensionToken(parsedUrl.searchParams.get('extension'));
    } catch {
        return undefined;
    }
};

const normalizeExtensionToken = (
    value: string | null | undefined
): string | undefined => {
    const extension = value?.trim().replace(/^\.+/, '').toLowerCase();
    return extension || undefined;
};
