import {
    DVR_ERROR_CODES,
    XTREAM_CLIENT_USER_AGENT,
    buildXtreamLiveUrls,
    type DvrScheduledSourceRef,
} from '@iptvnator/shared/interfaces';
import { parseAppPlaylist } from '@iptvnator/shared/database';
import { eq } from 'drizzle-orm';
import type { DatabaseInstance } from '../database/connection';
import * as schema from '../database/schema';
import { assertRemoteUrlAllowed, UnsafeUrlError } from '../events/url-safety';
import { DvrError, resolveRuntimeDvrHeaders } from './dvr-channel-key';

export type XtreamDvrSource = Extract<
    DvrScheduledSourceRef,
    { sourceType: 'xtream' }
>;

export interface ResolvedDvrStream {
    streamUrl: string;
    fallbackStreamUrl?: string;
    headers: Record<string, string>;
}

function readOptionalString(value: unknown): string | undefined {
    return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function buildAndValidateXtreamUrls(
    row: typeof schema.playlists.$inferSelect,
    parsed: Record<string, unknown>,
    source: XtreamDvrSource
): Promise<{ streamUrl: string; fallbackStreamUrl?: string }> {
    const serverUrl = readOptionalString(parsed['serverUrl']) ?? readOptionalString(row.serverUrl);
    const username = readOptionalString(parsed['username']) ?? readOptionalString(row.username);
    const password = readOptionalString(parsed['password']) ?? readOptionalString(row.password);

    if (!serverUrl || !username || !password) {
        throw new DvrError(
            DVR_ERROR_CODES.PLAYLIST_NOT_FOUND,
            'Xtream playlist credentials are missing'
        );
    }

    let urls: { streamUrl: string; fallbackStreamUrl?: string };
    try {
        urls = buildXtreamLiveUrls({
            serverUrl,
            username,
            password,
            xtreamId: source.xtreamId,
            streamFormat: source.streamFormat,
        });
    } catch (error) {
        throw new DvrError(
            DVR_ERROR_CODES.UNSUPPORTED_STREAM_FORMAT,
            error instanceof Error ? error.message : 'Invalid Xtream URL'
        );
    }

    return validateXtreamResolvedUrls(urls);
}

async function validateXtreamResolvedUrls(urls: {
    streamUrl: string;
    fallbackStreamUrl?: string;
}): Promise<{ streamUrl: string; fallbackStreamUrl?: string }> {
    try {
        await assertRemoteUrlAllowed(urls.streamUrl, {
            allowPrivateNetworks: true,
        });
        if (urls.fallbackStreamUrl) {
            await assertRemoteUrlAllowed(urls.fallbackStreamUrl, {
                allowPrivateNetworks: true,
            });
        }
        return urls;
    } catch (error) {
        if (error instanceof UnsafeUrlError) {
            throw new DvrError(
                DVR_ERROR_CODES.UNSUPPORTED_STREAM_FORMAT,
                error.message
            );
        }
        throw error;
    }
}

function buildXtreamRuntimeHeaders(
    row: typeof schema.playlists.$inferSelect,
    parsed: Record<string, unknown>,
    storedHeaders?: Record<string, string>
): Record<string, string> {
    return resolveRuntimeDvrHeaders({
        headers: storedHeaders,
        userAgent:
            readOptionalString(storedHeaders?.['User-Agent']) ??
            readOptionalString(parsed['userAgent']) ??
            readOptionalString(row.userAgent) ??
            XTREAM_CLIENT_USER_AGENT,
        origin:
            readOptionalString(storedHeaders?.['Origin']) ??
            readOptionalString(parsed['origin']) ??
            readOptionalString(row.origin),
        referer:
            readOptionalString(storedHeaders?.['Referer']) ??
            readOptionalString(parsed['referrer']) ??
            readOptionalString(row.referrer),
    });
}

export async function resolveXtreamDvrStream(
    db: DatabaseInstance,
    source: XtreamDvrSource,
    storedHeaders?: Record<string, string>
): Promise<ResolvedDvrStream> {
    const rows = await db
        .select()
        .from(schema.playlists)
        .where(eq(schema.playlists.id, source.playlistId))
        .limit(1);
    const row = rows[0];
    if (!row) {
        throw new DvrError(
            DVR_ERROR_CODES.PLAYLIST_NOT_FOUND,
            'Xtream playlist not found'
        );
    }

    const parsed = parseAppPlaylist(row);
    const urls = await buildAndValidateXtreamUrls(row, parsed, source);
    const headers = buildXtreamRuntimeHeaders(row, parsed, storedHeaders);

    return {
        streamUrl: urls.streamUrl,
        ...(urls.fallbackStreamUrl
            ? { fallbackStreamUrl: urls.fallbackStreamUrl }
            : {}),
        headers,
    };
}
