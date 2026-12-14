import {
    DVR_ERROR_CODES,
    STALKER_MAG_USER_AGENT,
    STALKER_STB_PROFILE_PARAMS,
    StalkerPortalActions,
    buildStalkerIdentityRequestContext,
    buildStalkerRequestUrl,
    buildStalkerSerialCfduid,
    classifyStalkerAuthFailureBody,
    isFullStalkerPortalPlaylist,
    isStalkerAuthFailureResponse,
    isStalkerStreamCredentialSafe,
    loadStalkerProtocolHash,
    normalizeStalkerPlaybackCommand,
    normalizeStalkerSerialNumber,
    resolveStalkerStaticPlaybackUrl,
    type DvrScheduledSourceRef,
} from '@iptvnator/shared/interfaces';
import { parseAppPlaylist } from '@iptvnator/shared/database';
import { eq } from 'drizzle-orm';
import { randomBytes } from 'node:crypto';
import type { DatabaseInstance } from '../database/connection';
import * as schema from '../database/schema';
import { assertRemoteUrlAllowed, UnsafeUrlError } from '../events/url-safety';
import { requestWithValidatedRedirects } from '../util/validated-axios';
import { DvrError, resolveRuntimeDvrHeaders } from './dvr-channel-key';
import type { ResolvedDvrStream } from './dvr-xtream-resolver';

export type StalkerDvrSource = Extract<DvrScheduledSourceRef, { sourceType: 'stalker' }>;

const STALKER_STREAM_USER_AGENT = 'KSPlayer';
const URL_POLICY = { allowPrivateNetworks: true } as const;

interface StalkerPortalRecord {
    portalUrl: string;
    macAddress: string;
    serialNumber?: string;
    isFullStalkerPortal?: boolean;
    deviceId1?: string;
    deviceId2?: string;
    signature1?: string;
    signature2?: string;
    username?: string;
    password?: string;
    userAgent?: string;
    origin?: string;
    referrer?: string;
}

type StalkerJsonResponse = { js?: Record<string, unknown> | boolean; [key: string]: unknown };

function str(value: unknown): string | undefined {
    return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function resolveRelativeStalkerCmd(portalUrl: string, rawCmd: string): string {
    const cleaned = normalizeStalkerPlaybackCommand(rawCmd);
    if (!cleaned || /^https?:\/\//i.test(cleaned)) return cleaned;
    try {
        const portal = new URL(portalUrl);
        const apiSuffix = /\/(?:portal\.php|server\/load\.php|[^/]*\.php)$/i;
        let basePath = '';
        if (apiSuffix.test(portal.pathname)) {
            basePath = portal.pathname.replace(apiSuffix, '');
        } else {
            const parts = portal.pathname.split('/');
            const idx = parts.findIndex((p) => ['stalker_portal', 'c', 'portal'].includes(p));
            if (idx >= 0) basePath = '/' + parts.slice(1, idx + 1).join('/');
        }
        return cleaned.startsWith('/') ? `${portal.origin}${basePath}${cleaned}` : cleaned;
    } catch {
        return cleaned;
    }
}

async function callStalkerPortal(
    record: StalkerPortalRecord,
    params: Record<string, string | number>,
    token?: string
): Promise<StalkerJsonResponse> {
    await assertRemoteUrlAllowed(record.portalUrl, URL_POLICY);
    const { requestParams, headers } = buildStalkerIdentityRequestContext({
        macAddress: record.macAddress,
        params,
        token,
        serialNumber: record.serialNumber,
    });
    if (record.userAgent) headers['User-Agent'] = record.userAgent;
    const fullUrl = buildStalkerRequestUrl(record.portalUrl, requestParams);
    const response = await requestWithValidatedRedirects<StalkerJsonResponse>(
        fullUrl,
        {
            method: 'GET',
            headers,
            timeout: params['action'] === 'create_link' ? 30_000 : 15_000,
            validateStatus: (status) => status >= 200 && status < 300,
        },
        URL_POLICY
    );
    if (classifyStalkerAuthFailureBody(response.data) || isStalkerAuthFailureResponse(response.data)) {
        throw new DvrError(DVR_ERROR_CODES.STREAM_UNREACHABLE, 'Stalker portal authentication failed');
    }
    return response.data;
}

async function authenticateStalkerSession(record: StalkerPortalRecord): Promise<string> {
    const { hashStalkerProtocolValue, STALKER_HASH_ALGORITHM } = await loadStalkerProtocolHash();
    const prehash = await hashStalkerProtocolValue(
        record.macAddress.toUpperCase(),
        STALKER_HASH_ALGORITHM.SHA1
    );
    const handshake = await callStalkerPortal(record, {
        type: 'stb',
        action: StalkerPortalActions.Handshake,
        token: '',
        prehash,
        JsHttpRequest: '1-xml',
    });
    const hsJs = (handshake?.js ?? {}) as Record<string, unknown>;
    const token = str(hsJs['token']);
    if (!token) {
        throw new DvrError(DVR_ERROR_CODES.STREAM_UNREACHABLE, 'Stalker handshake did not return a token');
    }
    const random = str(hsJs['random']) ?? randomBytes(20).toString('hex');
    const notValidToken = Number(hsJs['not_valid'] ?? 0) === 1 ? '1' : '0';

    const profileParams = (authSecondStep: '0' | '1') => ({
        type: 'stb',
        action: 'get_profile',
        ...STALKER_STB_PROFILE_PARAMS,
        not_valid_token: notValidToken,
        auth_second_step: authSecondStep,
        metrics: JSON.stringify({
            mac: record.macAddress,
            model: 'MAG250',
            type: 'STB',
            random,
            ...(record.serialNumber ? { sn: record.serialNumber } : {}),
        }),
        ...(record.serialNumber ? { sn: record.serialNumber } : {}),
        ...(record.deviceId1 ? { device_id: record.deviceId1 } : {}),
        ...(record.deviceId2 ? { device_id2: record.deviceId2 } : {}),
        ...(record.signature1 ? { signature: record.signature1 } : {}),
        ...(record.signature2 ? { signature2: record.signature2 } : {}),
        prehash,
        JsHttpRequest: '1-xml',
    });

    let profile = await callStalkerPortal(record, profileParams('0'), token);
    let profileJs = (profile?.js ?? {}) as Record<string, unknown>;
    if (Number(profileJs['status']) === 2) {
        if (!record.username || !record.password) {
            throw new DvrError(DVR_ERROR_CODES.STREAM_UNREACHABLE, 'Stalker portal requires login credentials');
        }
        const authRes = await callStalkerPortal(
            record,
            {
                type: 'stb',
                action: StalkerPortalActions.DoAuth,
                login: record.username,
                password: record.password,
                ...(record.deviceId1 ? { device_id: record.deviceId1 } : {}),
                ...(record.deviceId2 ? { device_id2: record.deviceId2 } : {}),
                JsHttpRequest: '1-xml',
            },
            token
        );
        if (authRes?.js !== true) {
            throw new DvrError(DVR_ERROR_CODES.STREAM_UNREACHABLE, 'Stalker do_auth failed');
        }
        profile = await callStalkerPortal(record, profileParams('1'), token);
        profileJs = (profile?.js ?? {}) as Record<string, unknown>;
        if (Number(profileJs['status']) === 2) {
            throw new DvrError(DVR_ERROR_CODES.STREAM_UNREACHABLE, 'Stalker do_auth rejected');
        }
    }
    return token;
}

function buildStreamHeaders(
    record: StalkerPortalRecord,
    streamUrl: string,
    token: string | undefined,
    storedHeaders?: Record<string, string>
): Record<string, string> {
    if (!isStalkerStreamCredentialSafe(record.portalUrl, streamUrl)) {
        return resolveRuntimeDvrHeaders({
            headers: { ...storedHeaders, Accept: '*/*', Connection: 'keep-alive', 'Icy-MetaData': '1' },
            userAgent: STALKER_STREAM_USER_AGENT,
        });
    }
    const cookieParts = [
        `mac=${record.macAddress}`,
        'stb_lang=en_US@rg=dezzzz',
        'timezone=Europe/Berlin',
        ...(record.serialNumber ? [`__cfduid=${buildStalkerSerialCfduid(record.serialNumber)}`] : []),
    ];
    let portalOrigin: string | undefined;
    try {
        portalOrigin = new URL(record.portalUrl).origin;
    } catch {
        portalOrigin = undefined;
    }
    return resolveRuntimeDvrHeaders({
        headers: {
            ...storedHeaders,
            Cookie: cookieParts.join('; '),
            'X-User-Agent': STALKER_MAG_USER_AGENT,
            ...(record.serialNumber ? { SN: record.serialNumber } : {}),
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        userAgent: str(storedHeaders?.['User-Agent']) ?? record.userAgent ?? STALKER_MAG_USER_AGENT,
        origin: str(storedHeaders?.['Origin']) ?? record.origin ?? portalOrigin,
        referer: str(storedHeaders?.['Referer']) ?? record.referrer ?? portalOrigin,
    });
}

function buildStalkerPortalRecord(
    row: typeof schema.playlists.$inferSelect
): StalkerPortalRecord {
    const parsed = parseAppPlaylist(row);
    const portalUrl = str(parsed['portalUrl']) ?? str(row.portalUrl) ?? str(row.url);
    const macAddress = str(parsed['macAddress']) ?? str(row.macAddress);
    if (!portalUrl || !macAddress) {
        throw new DvrError(
            DVR_ERROR_CODES.PLAYLIST_NOT_FOUND,
            'Stalker portal configuration is incomplete'
        );
    }
    return {
        portalUrl,
        macAddress,
        serialNumber: normalizeStalkerSerialNumber(str(parsed['stalkerSerialNumber'])),
        isFullStalkerPortal:
            typeof parsed['isFullStalkerPortal'] === 'boolean'
                ? parsed['isFullStalkerPortal']
                : undefined,
        deviceId1: str(parsed['stalkerDeviceId1']),
        deviceId2: str(parsed['stalkerDeviceId2']),
        signature1: str(parsed['stalkerSignature1']),
        signature2: str(parsed['stalkerSignature2']),
        username: str(parsed['username']) ?? str(row.username),
        password: str(parsed['password']) ?? str(row.password),
        userAgent: str(parsed['userAgent']) ?? str(row.userAgent),
        origin: str(parsed['origin']) ?? str(row.origin),
        referrer: str(parsed['referrer']) ?? str(row.referrer),
    };
}

async function resolveStalkerLinkUrl(
    record: StalkerPortalRecord,
    source: StalkerDvrSource,
    isFull: boolean,
    initialToken: string | undefined
): Promise<{ resolvedUrl: string; token: string | undefined }> {
    let token = initialToken;
    if (isFull && !token) token = await authenticateStalkerSession(record);
    const linkRes = await callStalkerPortal(
        record,
        {
            type: 'itv',
            action: StalkerPortalActions.CreateLink,
            cmd: source.cmd,
            disable_ad: '0',
            download: '0',
            JsHttpRequest: '1-xml',
        },
        token
    );
    const linkJs = (linkRes?.js ?? {}) as Record<string, unknown>;
    if (typeof linkJs['error'] === 'string' && linkJs['error']) {
        throw new DvrError(DVR_ERROR_CODES.STREAM_UNREACHABLE, linkJs['error']);
    }
    return {
        resolvedUrl: resolveRelativeStalkerCmd(
            record.portalUrl,
            str(linkJs['cmd']) ?? ''
        ),
        token,
    };
}

export async function resolveStalkerDvrStream(
    db: DatabaseInstance,
    source: StalkerDvrSource,
    storedHeaders?: Record<string, string>
): Promise<ResolvedDvrStream> {
    const rows = await db
        .select()
        .from(schema.playlists)
        .where(eq(schema.playlists.id, source.playlistId))
        .limit(1);
    const row = rows[0];
    if (!row) {
        throw new DvrError(DVR_ERROR_CODES.PLAYLIST_NOT_FOUND, 'Stalker playlist not found');
    }

    const record = buildStalkerPortalRecord(row);
    const isFull = isFullStalkerPortalPlaylist({
        isFullStalkerPortal: record.isFullStalkerPortal,
        portalUrl: record.portalUrl,
    });
    const staticUrl = resolveStalkerStaticPlaybackUrl(
        { use_http_tmp_link: source.useHttpTmpLink, use_load_balancing: source.useLoadBalancing },
        source.cmd
    );

    let token: string | undefined;
    let resolvedUrl = staticUrl ?? '';
    if (staticUrl && isFull && isStalkerStreamCredentialSafe(record.portalUrl, staticUrl)) {
        try {
            token = await authenticateStalkerSession(record);
        } catch {
            resolvedUrl = '';
        }
    }

    if (!resolvedUrl) {
        ({ resolvedUrl, token } = await resolveStalkerLinkUrl(
            record,
            source,
            isFull,
            token
        ));
    }
    if (!resolvedUrl) {
        throw new DvrError(
            DVR_ERROR_CODES.STREAM_UNREACHABLE,
            'Stalker create_link returned no stream URL'
        );
    }
    try {
        await assertRemoteUrlAllowed(resolvedUrl, URL_POLICY);
    } catch (error) {
        if (error instanceof UnsafeUrlError) {
            throw new DvrError(DVR_ERROR_CODES.UNSUPPORTED_STREAM_FORMAT, error.message);
        }
        throw error;
    }

    return {
        streamUrl: resolvedUrl,
        headers: buildStreamHeaders(record, resolvedUrl, token, storedHeaders),
    };
}
