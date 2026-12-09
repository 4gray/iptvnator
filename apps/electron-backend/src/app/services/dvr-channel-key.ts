import {
    DVR_ERROR_CODES,
    STORED_HEADER_ALLOWLIST,
    type DvrErrorCode,
} from '@iptvnator/shared/interfaces';
import { redactSensitiveData } from '@iptvnator/shared/logging';

export class DvrError extends Error {
    constructor(
        public readonly code: DvrErrorCode,
        message?: string
    ) {
        super(message ?? code);
        this.name = 'DvrError';
    }
}

export interface DvrChannelIdentity {
    sourceItemKey?: string | null;
    playlistId?: string | null;
    epgChannelId?: string | null;
    channelName?: string | null;
}

export function normalizeChannelName(value: string | null | undefined): string {
    return (value ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
}

export function buildDvrChannelKey(identity: DvrChannelIdentity): string {
    const sourceItemKey = identity.sourceItemKey?.trim();
    if (sourceItemKey) {
        return `item:${sourceItemKey}`;
    }

    const playlistId = (identity.playlistId ?? '').trim();
    const channelToken =
        identity.epgChannelId?.trim() ||
        normalizeChannelName(identity.channelName);
    return `pl:${playlistId}|ch:${channelToken}`;
}

export function doDvrChannelsMatch(
    a: DvrChannelIdentity,
    b: DvrChannelIdentity
): boolean {
    const keyA = a.sourceItemKey?.trim();
    const keyB = b.sourceItemKey?.trim();
    if (keyA && keyB) {
        return keyA === keyB;
    }

    const playlistA = a.playlistId?.trim();
    const playlistB = b.playlistId?.trim();
    if (playlistA && playlistB && playlistA !== playlistB) {
        return false;
    }

    const epgA = a.epgChannelId?.trim();
    const epgB = b.epgChannelId?.trim();
    if (epgA && epgB) {
        return epgA === epgB;
    }

    const nameA = normalizeChannelName(a.channelName);
    const nameB = normalizeChannelName(b.channelName);
    return Boolean(nameA && nameB && nameA === nameB);
}

export function normalizeDvrHeaderValue(
    value: string | null | undefined
): string | undefined {
    if (typeof value !== 'string') {
        return undefined;
    }
    const trimmed = value.trim();
    // eslint-disable-next-line no-control-regex
    if (!trimmed || /[\u0000-\u001f\u007f]/.test(trimmed)) {
        return undefined;
    }
    return trimmed;
}

function setCaseInsensitiveHeader(
    target: Record<string, string>,
    name: string,
    value: string
): void {
    const lower = name.toLowerCase();
    for (const existing of Object.keys(target)) {
        if (existing.toLowerCase() === lower) {
            delete target[existing];
        }
    }
    target[name] = value;
}

export interface DvrHeaderInput {
    headers?: Record<string, string>;
    userAgent?: string;
    referer?: string;
    origin?: string;
}

export function resolveRuntimeDvrHeaders(
    input: DvrHeaderInput
): Record<string, string> {
    const result: Record<string, string> = {};

    if (input.headers && typeof input.headers === 'object') {
        for (const [rawKey, rawValue] of Object.entries(input.headers)) {
            const key = normalizeDvrHeaderValue(rawKey);
            const val = normalizeDvrHeaderValue(rawValue);
            if (key && val) {
                setCaseInsensitiveHeader(result, key, val);
            }
        }
    }

    const ua = normalizeDvrHeaderValue(input.userAgent);
    if (ua) setCaseInsensitiveHeader(result, 'User-Agent', ua);

    const origin = normalizeDvrHeaderValue(input.origin);
    if (origin) setCaseInsensitiveHeader(result, 'Origin', origin);

    const referer = normalizeDvrHeaderValue(input.referer);
    if (referer) setCaseInsensitiveHeader(result, 'Referer', referer);

    return result;
}

const ALLOWLIST_MAP = new Map<string, (typeof STORED_HEADER_ALLOWLIST)[number]>(
    STORED_HEADER_ALLOWLIST.map((name) => [name.toLowerCase(), name])
);

export function filterStoredDvrHeaders(
    input: DvrHeaderInput | Record<string, string> | undefined
): Record<string, string> | undefined {
    if (!input) {
        return undefined;
    }

    const runtime =
        'headers' in input ||
        'userAgent' in input ||
        'referer' in input ||
        'origin' in input
            ? resolveRuntimeDvrHeaders(input as DvrHeaderInput)
            : resolveRuntimeDvrHeaders({
                  headers: input as Record<string, string>,
              });

    const filtered: Record<string, string> = {};
    for (const [key, value] of Object.entries(runtime)) {
        const canonical = ALLOWLIST_MAP.get(key.toLowerCase());
        if (canonical) {
            filtered[canonical] = value;
        }
    }

    return Object.keys(filtered).length > 0 ? filtered : undefined;
}

export function serializeStoredDvrHeaders(
    input: DvrHeaderInput | Record<string, string> | undefined
): string | null {
    const filtered = filterStoredDvrHeaders(input);
    return filtered ? JSON.stringify(filtered) : null;
}

export function redactDvrErrorMessage(
    error: unknown,
    fallbackCode: DvrErrorCode = DVR_ERROR_CODES.STREAM_UNREACHABLE
): string {
    if (error instanceof DvrError) {
        return error.code;
    }
    const raw =
        error instanceof Error
            ? error.message
            : typeof error === 'string'
              ? error
              : '';
    const trimmed = raw.trim();
    if (!trimmed) {
        return fallbackCode;
    }
    const redacted = redactSensitiveData(trimmed);
    return typeof redacted === 'string' && redacted.trim()
        ? redacted.trim()
        : fallbackCode;
}
