/**
 * Pure Stalker `cmd` normalization and link-semantics helpers shared by the
 * Stalker frontend and Electron DVR resolver without crossing Nx portal
 * library boundaries.
 */

export interface StalkerLinkFlagSource {
    use_http_tmp_link?: unknown;
    use_load_balancing?: unknown;
}

const HTTP_SCHEME = /^https?:\/\//i;
const HTTP_URL_WITH_AUTHORITY = /^https?:\/\/[^/]/i;

const PORTAL_LOCAL_HOSTNAMES = new Set([
    'localhost',
    'localhost.localdomain',
    '0.0.0.0',
    '::1',
    '::',
]);

const LOCALHOST_SUFFIX = '.localhost';
const IPV4_LOOPBACK = /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/;
const IPV6_MAPPED_IPV4 = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/;

export function hasStalkerHttpScheme(value: string): boolean {
    return HTTP_SCHEME.test(value);
}

export function isPlayableStalkerHttpUrl(value: string): boolean {
    return HTTP_URL_WITH_AUTHORITY.test(value);
}

export function normalizeStalkerPlaybackCommand(value: string): string {
    const trimmed = String(value ?? '').trim();
    if (!trimmed) {
        return '';
    }

    const splitAt = trimmed.indexOf(' ');
    if (splitAt > 0) {
        const candidate = trimmed.slice(splitAt + 1).trim();
        if (
            hasStalkerHttpScheme(candidate) ||
            candidate.startsWith('/') ||
            candidate.startsWith('?')
        ) {
            return candidate;
        }
    }

    return trimmed;
}

function isPortalLocalHostname(hostname: string): boolean {
    const host = hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '');
    if (
        PORTAL_LOCAL_HOSTNAMES.has(host) ||
        host.endsWith(LOCALHOST_SUFFIX) ||
        IPV4_LOOPBACK.test(host)
    ) {
        return true;
    }

    if (host.startsWith('::ffff:')) {
        const tail = host.slice('::ffff:'.length);
        if (IPV4_LOOPBACK.test(tail) || tail === '0.0.0.0') {
            return true;
        }
    }

    const mapped = IPV6_MAPPED_IPV4.exec(host);
    if (!mapped) {
        return false;
    }

    const high = Number.parseInt(mapped[1], 16);
    const low = Number.parseInt(mapped[2], 16);
    return high >>> 8 === 0x7f || (high === 0 && low === 0);
}

export function hasStalkerLinkFlagEvidence(
    source: StalkerLinkFlagSource | null | undefined
): boolean {
    return (
        source?.use_http_tmp_link != null || source?.use_load_balancing != null
    );
}

export function isStalkerPortalFlagEnabled(value: unknown): boolean {
    if (value === null || value === undefined) {
        return false;
    }

    if (typeof value === 'boolean') {
        return value;
    }

    if (typeof value === 'number') {
        return Number.isFinite(value) && value !== 0;
    }

    const normalized = String(value).trim().toLowerCase();
    if (!normalized) {
        return false;
    }

    return normalized !== '0' && normalized !== 'false';
}

export function requiresStalkerTemporaryLink(
    source: StalkerLinkFlagSource | null | undefined
): boolean {
    return (
        isStalkerPortalFlagEnabled(source?.use_http_tmp_link) ||
        isStalkerPortalFlagEnabled(source?.use_load_balancing)
    );
}

export function resolveStalkerStaticPlaybackUrl(
    source: StalkerLinkFlagSource | null | undefined,
    cmd: string
): string | null {
    if (
        !hasStalkerLinkFlagEvidence(source) ||
        requiresStalkerTemporaryLink(source)
    ) {
        return null;
    }

    const url = normalizeStalkerPlaybackCommand(cmd);
    if (!isPlayableStalkerHttpUrl(url)) {
        return null;
    }

    try {
        if (isPortalLocalHostname(new URL(url).hostname.toLowerCase())) {
            return null;
        }
    } catch {
        return null;
    }

    return url;
}
