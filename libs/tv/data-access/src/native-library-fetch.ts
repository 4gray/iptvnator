import { LibraryTransportError } from './library-error';
import { webOsDeviceServiceUri } from './device-service';
import { hasLunaBus, lunaCall, type LunaReply } from './luna';
import { needsNativePairing } from './native-pairing';
import { PendingLibraryReads } from './pending-library-reads';
import { tvLibraryReadOptimizations } from './library-read-optimizations';

export async function readNativeLibraryReply(
    value: unknown,
    signal: AbortSignal,
    method: 'libraryReply' | 'secureReply' = 'libraryReply'
): Promise<string> {
    const reply = value as { id?: unknown; length?: unknown };
    if (
        typeof reply?.id !== 'string' ||
        !/^[a-f0-9]{48}$/.test(reply.id) ||
        typeof reply.length !== 'number' ||
        !Number.isSafeInteger(reply.length) ||
        reply.length <= 0 ||
        reply.length > 16 * 1024 * 1024
    )
        throw new Error('Invalid native library reply.');
    const uri = webOsDeviceServiceUri().replace(/\/start$/, '/' + method);
    const parts: string[] = [];
    let offset = 0;
    try {
        while (offset < reply.length) {
            if (signal.aborted)
                throw new DOMException('Cancelled.', 'AbortError');
            const chunk = await lunaCall(
                uri,
                { id: reply.id, offset },
                signal,
                5000
            );
            if (
                chunk?.returnValue !== true ||
                typeof chunk.body !== 'string' ||
                !chunk.body.length ||
                chunk.body.length > 65536 ||
                offset + chunk.body.length > reply.length ||
                chunk.done !== (offset + chunk.body.length === reply.length)
            )
                throw new Error('Native library reply interrupted.');
            parts.push(chunk.body);
            offset += chunk.body.length;
        }
        return parts.join('');
    } finally {
        if (offset < reply.length)
            void lunaCall(
                uri,
                { id: reply.id, offset, discard: true },
                new AbortController().signal,
                2000
            );
    }
}

function nativeRequest(
    backend: string,
    path: string,
    instanceId: string,
    init: RequestInit & { requireCatalogueFence?: boolean }
) {
    const headers =
        init.headers === undefined ? new Headers() : new Headers(init.headers);
    const authorization = headers.get('authorization');
    const token =
        authorization === null
            ? undefined
            : /^Bearer ([^\r\n]+)$/i.exec(authorization)?.[1];
    if (authorization !== null && !token)
        throw new Error('Invalid native library access token.');

    const deviceKey = headers.get('x-iptvnator-device-key') ?? undefined;
    if (deviceKey !== undefined && !/^[A-Za-z0-9_-]{43}$/.test(deviceKey))
        throw new Error('Invalid native library device key.');
    const ifMatch = headers.get('if-match') ?? undefined;
    const ifNoneMatch = headers.get('if-none-match') ?? undefined;
    const forwardedInstance = headers.get('x-iptvnator-instance-id');
    if (forwardedInstance && forwardedInstance !== instanceId)
        throw new Error('Library identity changed.');
    const body = init.body ?? undefined;
    if (body !== undefined && typeof body !== 'string')
        throw new Error('Unsupported native library body.');
    return {
        backend,
        path,
        method: init.method ?? 'GET',
        instanceId,
        token,
        deviceKey,

        body,
        ifMatch,
        ifNoneMatch,
        ...(init.requireCatalogueFence ? { requireCatalogueFence: true } : {}),
    };
}

async function nativeResponse(
    reply: LunaReply | undefined,
    signal: AbortSignal
): Promise<Response> {
    if (
        reply?.returnValue === false &&
        reply.transportUnavailable === true &&
        reply.status === undefined
    )
        throw new LibraryTransportError(
            'Server library transport unavailable.'
        );
    if (reply?.returnValue !== true || typeof reply.status !== 'number')
        throw new Error(
            typeof reply?.errorText === 'string'
                ? reply.errorText
                : 'Native library service unavailable.'
        );
    const text = reply.reply
        ? await readNativeLibraryReply(reply.reply, signal)
        : reply.body;
    if (typeof text !== 'string')
        throw new Error('Invalid native library response.');
    const metadata = reply.headers as Record<string, unknown> | undefined;
    const etag = metadata?.etag;
    return new Response([204, 205, 304].includes(reply.status) ? null : text, {
        status: reply.status,
        headers: {
            'Content-Type': 'application/json',
            ...(typeof etag === 'string' &&
            /^"[\x21\x23-\x7e]{1,512}"$/.test(etag)
                ? { ETag: etag }
                : {}),
        },
    });
}

type LibraryRequestInit = RequestInit & {
    requireCatalogueFence?: boolean;
    coalesceRead?: boolean;
};
const pendingNativeReads = new PendingLibraryReads<Response>();

async function readNative(
    params: ReturnType<typeof nativeRequest>,
    signal: AbortSignal,
    timeout: number
) {
    const reply = await lunaCall(
        webOsDeviceServiceUri().replace(/\/start$/, '/libraryRequest'),
        params,
        signal,
        timeout
    );
    if (signal.aborted) throw new DOMException('Cancelled.', 'AbortError');
    return nativeResponse(reply, signal);
}

function shouldCoalesceRead(
    init: LibraryRequestInit,
    params: ReturnType<typeof nativeRequest>
) {
    return (
        init.coalesceRead &&
        tvLibraryReadOptimizations() &&
        params.method === 'GET' &&
        !params.ifMatch &&
        !params.ifNoneMatch &&
        (params.path === '/v1/instance' ||
            /^\/v1\/playlists\/[^/?]+$/.test(params.path))
    );
}

/** Native legacy transport for explicitly allowlisted library paths only. */
export async function libraryFetch(
    backend: string,
    path: string,
    instanceId: string,
    init: LibraryRequestInit = {},
    timeout = 15000
): Promise<Response> {
    const headers =
        init.headers === undefined ? new Headers() : new Headers(init.headers);
    if (
        !needsNativePairing() &&
        !(hasLunaBus() && headers.has('x-iptvnator-device-key'))
    ) {
        if (init.requireCatalogueFence)
            throw new Error('Native catalogue fence unavailable.');
        try {
            return await fetch(backend + path, init);
        } catch (error) {
            if (
                error instanceof TypeError ||
                (error instanceof Error && error.name === 'AbortError')
            )
                throw new LibraryTransportError(
                    'Server library transport unavailable.'
                );
            throw error;
        }
    }
    const signal = init.signal ?? new AbortController().signal;
    if (signal.aborted) throw new DOMException('Cancelled.', 'AbortError');
    const params = nativeRequest(backend, path, instanceId, init);
    // Only explicitly opted-in public capability or source preflight reads.
    // Exact typed request includes backend, instance and credentials; never
    // share mutation/postcondition or personal data requests.
    if (shouldCoalesceRead(init, params)) {
        const response = await pendingNativeReads.run(
            JSON.stringify([params, timeout]),
            signal,
            (owned) => readNative(params, owned, timeout)
        );
        if (signal.aborted) throw new DOMException('Cancelled.', 'AbortError');
        return response.clone();
    }
    return readNative(params, signal, timeout);
}

export function libraryRequestInit(
    init: LibraryRequestInit,
    signal: AbortSignal,
    token?: string
): LibraryRequestInit {
    return {
        ...init,
        signal,
        cache: 'no-store',
        redirect: 'error',
        headers: {
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
            ...init.headers,
        },
    };
}
