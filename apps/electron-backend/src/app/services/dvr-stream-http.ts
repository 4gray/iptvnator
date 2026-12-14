import { DVR_ERROR_CODES } from '@iptvnator/shared/interfaces';
import { PassThrough, type Readable, type Transform } from 'node:stream';
import {
    createBrotliDecompress,
    createGunzip,
    createInflate,
} from 'node:zlib';
import { assertRemoteUrlAllowed, UnsafeUrlError } from '../events/url-safety';
import {
    requestWithValidatedRedirects,
    type ValidatedAxiosResponse,
} from '../util/validated-axios';
import { DvrError } from './dvr-channel-key';
import type { HlsByteRange } from './dvr-hls-parser';

const URL_POLICY = { allowPrivateNetworks: true } as const;

const FFMPEG_STREAM_PROTOCOLS = new Set([
    'rtsp:',
    'rtsps:',
    'rtmp:',
    'rtmps:',
]);

export function isFfmpegStreamScheme(rawUrl: string): boolean {
    try {
        return FFMPEG_STREAM_PROTOCOLS.has(new URL(rawUrl).protocol);
    } catch {
        return false;
    }
}

export function isDashUrl(rawUrl: string): boolean {
    try {
        const parsed = new URL(rawUrl);
        return (
            /\.mpd(?:$|\?)/i.test(parsed.pathname + parsed.search) ||
            /\.mpd$/i.test(parsed.pathname)
        );
    } catch {
        return false;
    }
}

export function assertSupportedStreamUrl(rawUrl: string): URL {
    let parsed: URL;
    try {
        parsed = new URL(rawUrl);
    } catch {
        throw new DvrError(
            DVR_ERROR_CODES.UNSUPPORTED_STREAM_FORMAT,
            'Invalid stream URL'
        );
    }
    if (/[\r\n\0]/.test(rawUrl)) {
        throw new DvrError(
            DVR_ERROR_CODES.UNSUPPORTED_STREAM_FORMAT,
            'Invalid stream URL'
        );
    }
    const isHttp = parsed.protocol === 'http:' || parsed.protocol === 'https:';
    if (!isHttp && !FFMPEG_STREAM_PROTOCOLS.has(parsed.protocol)) {
        throw new DvrError(
            DVR_ERROR_CODES.UNSUPPORTED_STREAM_FORMAT,
            'Unsupported stream protocol for DVR recording'
        );
    }
    if (!parsed.hostname) {
        throw new DvrError(
            DVR_ERROR_CODES.UNSUPPORTED_STREAM_FORMAT,
            'Stream URL is missing host'
        );
    }
    return parsed;
}

export async function validateStreamUrl(rawUrl: string): Promise<URL> {
    assertSupportedStreamUrl(rawUrl);
    try {
        return await assertRemoteUrlAllowed(rawUrl, URL_POLICY);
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

export async function sleepAbortable(
    ms: number,
    signal: AbortSignal
): Promise<void> {
    if (signal.aborted || ms <= 0) return;
    await new Promise<void>((resolve) => {
        const timer = setTimeout(() => {
            signal.removeEventListener('abort', onAbort);
            resolve();
        }, ms);
        const onAbort = () => {
            clearTimeout(timer);
            resolve();
        };
        signal.addEventListener('abort', onAbort, { once: true });
    });
}

export function maybeDecompressHttpStream(
    source: Readable,
    contentEncodingHeader: unknown
): Readable {
    const raw = String(contentEncodingHeader ?? '').trim();
    if (!raw) return source;
    const encodings = raw
        .toLowerCase()
        .split(',')
        .map((part) => part.trim())
        .filter((part) => part && part !== 'identity')
        .reverse();
    if (encodings.length === 0) return source;

    let current: Readable = source;
    for (const enc of encodings) {
        let transform: Transform;
        if (enc === 'gzip' || enc === 'x-gzip') {
            transform = createGunzip();
        } else if (enc === 'deflate') {
            transform = createInflate();
        } else if (enc === 'br') {
            transform = createBrotliDecompress();
        } else {
            continue;
        }
        const out = new PassThrough();
        current.once('error', (err) => transform.destroy(err));
        transform.once('error', (err) => out.destroy(err));
        out.once('close', () => {
            if (!source.destroyed) source.destroy();
        });
        current.pipe(transform).pipe(out);
        current = out;
    }
    return current;
}

export async function openDvrStreamRequest(
    url: string,
    headers: Record<string, string>,
    inactivityMs: number,
    signal: AbortSignal
): Promise<ValidatedAxiosResponse<Readable>> {
    await validateStreamUrl(url);
    const response = await requestWithValidatedRedirects<Readable>(
        url,
        {
            method: 'GET',
            headers: { ...headers, 'Accept-Encoding': 'identity' },
            responseType: 'stream',
            decompress: false,
            signal,
            timeout: inactivityMs,
            validateStatus: () => true,
        },
        URL_POLICY
    );
    const decoded = maybeDecompressHttpStream(
        response.data,
        response.headers?.['content-encoding']
    );
    if (decoded !== response.data) {
        return { ...response, data: decoded };
    }
    return response;
}

export async function fetchDvrText(
    url: string,
    headers: Record<string, string>,
    signal: AbortSignal
): Promise<{ text: string; finalUrl: string }> {
    await validateStreamUrl(url);
    const response = await requestWithValidatedRedirects<string>(
        url,
        {
            method: 'GET',
            headers: { ...headers, 'Accept-Encoding': 'identity' },
            responseType: 'text',
            transformResponse: [(data) => data],
            signal,
            timeout: 20_000,
            validateStatus: (status) => status >= 200 && status < 300,
        },
        URL_POLICY
    );
    return {
        text: (typeof response.data === 'string'
            ? response.data
            : String(response.data ?? '')
        ).replace(/^\uFEFF/, ''),
        finalUrl: response.finalUrl,
    };
}

export async function fetchDvrBinary(
    url: string,
    headers: Record<string, string>,
    signal: AbortSignal,
    byteRange?: HlsByteRange
): Promise<Buffer> {
    await validateStreamUrl(url);
    const reqHeaders: Record<string, string> = {
        ...headers,
        'Accept-Encoding': 'identity',
    };
    if (byteRange) {
        const start = byteRange.offset ?? 0;
        reqHeaders['Range'] = `bytes=${start}-${start + byteRange.length - 1}`;
    }
    const response = await requestWithValidatedRedirects<ArrayBuffer>(
        url,
        {
            method: 'GET',
            headers: reqHeaders,
            responseType: 'arraybuffer',
            decompress: false,
            signal,
            timeout: 30_000,
            validateStatus: (status) => status >= 200 && status < 300,
        },
        URL_POLICY
    );
    return Buffer.from(response.data);
}
