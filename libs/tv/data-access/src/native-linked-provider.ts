import { accessFor } from './cloudflare-access-session';
import type { LibrarySettings, Source } from '@iptvnator/tv/util';
import { webOsDeviceServiceUri } from './device-service';
import { lunaCall } from './luna';
import { readNativeLibraryReply } from './native-library-fetch';
import {
    ProviderRequestError,
    failureCode,
    PROVIDER_CLIENT_TIMEOUT_MS,
} from './gateway';

function metadataInput(params: Record<string, string | number>) {
    const action =
        params.action === undefined ? 'account-default' : String(params.action);
    const detail =
        action === 'get_vod_info'
            ? 'vod_id'
            : action === 'get_series_info'
              ? 'series_id'
              : action === 'get_short_epg'
                ? 'stream_id'
                : undefined;
    if (
        (!detail &&
            ![
                'account-default',
                'get_account_info',
                'get_profile',
                'get_live_categories',
                'get_vod_categories',
                'get_series_categories',
            ].includes(action)) ||
        Object.keys(params).some(
            (key) =>
                ![
                    'action',
                    'username',
                    'password',
                    ...(detail ? [detail] : []),
                    ...(action === 'get_short_epg' ? ['limit'] : []),
                ].includes(key)
        )
    )
        throw new Error('Unsupported linked provider metadata request.');
    const mediaId = detail ? String(params[detail] ?? '') : undefined;
    if (
        detail &&
        (!mediaId || !/^\d{1,15}$/.test(mediaId) || Number(mediaId) <= 0)
    )
        throw new Error('Invalid linked provider media identity.');
    if (action === 'get_short_epg' && Number(params.limit) !== 12)
        throw new Error('Unsupported linked provider EPG request.');
    return {
        action,
        mediaId,
        ...(action === 'get_short_epg' ? { limit: 12 } : {}),
    };
}
function metadataResult(status: number, value: unknown): unknown {
    const body =
        value !== null && typeof value === 'object'
            ? (value as Record<string, unknown>)
            : undefined;
    if (status < 200 || status >= 300)
        throw new ProviderRequestError(
            status,
            false,
            body?.message === 'Provider target not found',
            false,
            failureCode(body?.code)
        );
    if (
        body?.type === 'ERROR' ||
        Number(body?.status) >= 400 ||
        (body?.message && !('payload' in body))
    )
        throw new ProviderRequestError(
            Number(body?.status) || 502,
            true,
            false,
            false,
            failureCode(body?.code)
        );
    if (!body || !('payload' in body))
        throw new ProviderRequestError(
            502,
            true,
            false,
            false,
            'INVALID_REPLY'
        );
    return body.payload;
}

export async function nativeLinkedProviderMeta(
    library: LibrarySettings,
    source: Source,
    sourceEtag: string,
    params: Record<string, string | number>,
    signal: AbortSignal,
    sourceFenced?: () => void
): Promise<unknown> {
    if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
    requireLinkedAccount(source, params);
    const access = library.access
        ? await accessFor(
              library.access,
              library.url,
              library.instanceId,
              signal
          )
        : undefined;
    const reply = await lunaCall(
        webOsDeviceServiceUri().replace(/\/start$/, '/linkedProviderMeta'),
        {
            backend: library.url,
            instanceId: library.instanceId,
            token: access?.accessToken ?? library.token,
            ...(access ? { deviceKey: access.deviceKey } : {}),
            sourceId: source.libraryId,
            sourceEtag,
            mode: 'server',
            ...metadataInput(params),
        },
        signal,
        PROVIDER_CLIENT_TIMEOUT_MS.portal
    );
    if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
    const {
        status,
        value,
        sourceFenced: fenced,
    } = await decodeMetadataReply(reply, signal);
    const payload = metadataResult(status, value);
    if (fenced === true) sourceFenced?.();
    return payload;
}

function requireLinkedAccount(
    source: Source,
    params: Record<string, string | number>
) {
    if (
        source.provider !== 'xtream' ||
        source.searchBrowsing !== 'server' ||
        !source.libraryId ||
        params.username !== (source.username?.trim() ?? '') ||
        params.password !== (source.password?.trim() ?? '')
    )
        throw new Error(
            'Linked provider account is not selected for server browsing.'
        );
}

async function decodeMetadataReply(
    reply: Awaited<ReturnType<typeof lunaCall>>,
    signal: AbortSignal
) {
    if (reply?.returnValue !== true || typeof reply.status !== 'number')
        throw new Error(
            typeof reply?.errorText === 'string'
                ? reply.errorText
                : 'Native linked provider metadata unavailable.'
        );
    const text = reply.reply
        ? await readNativeLibraryReply(reply.reply, signal)
        : reply.body;
    let value;
    try {
        value = typeof text === 'string' ? JSON.parse(text) : null;
    } catch {
        throw new ProviderRequestError(
            502,
            true,
            false,
            false,
            'INVALID_REPLY'
        );
    }
    return { status: reply.status, value, sourceFenced: reply.sourceFenced };
}
