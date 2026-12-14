export type XtreamPortalStatusType =
    'active' | 'inactive' | 'expired' | 'unavailable';

export interface XtreamPortalStatusResponseLike {
    user_info?: {
        auth?: boolean | number | string | null;
        exp_date?: number | string | null;
        status?: string | null;
    } | null;
}

export interface XtreamCredentialsFromUrl {
    password: string;
    username: string;
}

// panel_api.php is the legacy admin-flavored endpoint some panels hand out;
// it identifies an Xtream server just like the other two and must be
// stripped the same way, or the transport would append /player_api.php to it.
const XTREAM_API_ENDPOINT_PATTERN = /\/(?:get|player_api|panel_api)\.php$/i;

// Some Xtream panels challenge generic Node HTTP clients while allowing
// established IPTV players. Keep API, probe, and download requests aligned.
export const XTREAM_CLIENT_USER_AGENT = 'VLC/3.0.18 LibVLC/3.0.18';

export function normalizeXtreamServerUrl(value: string): string {
    const trimmed = value.trim();
    if (!trimmed) {
        throw new Error('Xtream URL is required');
    }

    const url = new URL(trimmed);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
        throw new Error('Only http and https Xtream URLs are supported');
    }

    if (url.username || url.password) {
        throw new Error('URL credentials are not supported');
    }

    const pathWithoutTrailingSlash = url.pathname.replace(/\/+$/, '');
    const basePath = pathWithoutTrailingSlash.replace(
        XTREAM_API_ENDPOINT_PATTERN,
        ''
    );

    return `${url.origin}${basePath}`;
}

export type XtreamLiveStreamFormat = 'ts' | 'm3u8' | 'auto';

export interface XtreamLiveUrlOptions {
    serverUrl: string;
    username: string;
    password: string;
    xtreamId: number;
    streamFormat: XtreamLiveStreamFormat;
}

export interface XtreamLiveUrls {
    streamUrl: string;
    fallbackStreamUrl?: string;
}

export function buildXtreamLiveUrls(
    opts: XtreamLiveUrlOptions
): XtreamLiveUrls {
    const serverUrl = normalizeXtreamServerUrl(opts.serverUrl);
    const rawUsername = opts.username.trim();
    const rawPassword = opts.password.trim();
    if (!rawUsername || !rawPassword) {
        throw new Error('Xtream username and password are required');
    }

    if (!Number.isFinite(opts.xtreamId) || opts.xtreamId <= 0) {
        throw new Error('Valid Xtream stream id is required');
    }

    const encodedUsername = encodeURIComponent(rawUsername);
    const encodedPassword = encodeURIComponent(rawPassword);
    const baseUrl = `${serverUrl}/live/${encodedUsername}/${encodedPassword}/${opts.xtreamId}`;

    if (opts.streamFormat === 'ts') {
        return { streamUrl: `${baseUrl}.ts` };
    }

    if (opts.streamFormat === 'm3u8') {
        return { streamUrl: `${baseUrl}.m3u8` };
    }

    return {
        streamUrl: `${baseUrl}.m3u8`,
        fallbackStreamUrl: `${baseUrl}.ts`,
    };
}

export function extractXtreamCredentialsFromUrl(
    value: string
): XtreamCredentialsFromUrl | null {
    let url: URL;
    try {
        url = new URL(value.trim());
    } catch {
        return null;
    }

    const username = url.searchParams.get('username')?.trim() ?? '';
    const password = url.searchParams.get('password')?.trim() ?? '';

    if (!username || !password) {
        return null;
    }

    return { username, password };
}

export function resolveXtreamPortalStatus(
    response: XtreamPortalStatusResponseLike | null | undefined,
    now = new Date()
): XtreamPortalStatusType {
    const userInfo = response?.user_info;
    if (!userInfo) {
        return 'unavailable';
    }

    const auth = normalizeAuthValue(userInfo.auth);
    if (auth === false) {
        return 'inactive';
    }

    const normalizedStatus = userInfo.status?.trim().toLowerCase() ?? '';
    if (normalizedStatus === 'expired') {
        return 'expired';
    }

    const isActive =
        normalizedStatus === 'active' ||
        (auth === true && normalizedStatus.length === 0);

    if (!isActive) {
        return normalizedStatus ? 'inactive' : 'unavailable';
    }

    const expirationTimestamp = parseXtreamExpiration(userInfo.exp_date);
    if (
        expirationTimestamp !== null &&
        expirationTimestamp * 1000 < now.getTime()
    ) {
        return 'expired';
    }

    return 'active';
}

/**
 * Reads the account expiration from an Xtream `get_account_info`-style
 * response as unix seconds. Returns null when the portal doesn't report one
 * (unlimited accounts answer with empty/zero/absent `exp_date`).
 */
export function resolveXtreamPortalExpiration(
    response: XtreamPortalStatusResponseLike | null | undefined
): number | null {
    return parseXtreamExpiration(response?.user_info?.exp_date);
}

function normalizeAuthValue(
    value: boolean | number | string | null | undefined
): boolean | null {
    if (value === true || value === 1 || value === '1') {
        return true;
    }

    if (value === false || value === 0 || value === '0') {
        return false;
    }

    return null;
}

function parseXtreamExpiration(
    value: number | string | null | undefined
): number | null {
    if (value === null || value === undefined || value === '') {
        return null;
    }

    const parsed = Number(value);
    if (!Number.isFinite(parsed) || parsed <= 0) {
        return null;
    }

    return parsed;
}
