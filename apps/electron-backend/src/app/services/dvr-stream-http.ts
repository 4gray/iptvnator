import { DVR_ERROR_CODES } from '@iptvnator/shared/interfaces';
import type { Readable } from 'node:stream';
import { assertRemoteUrlAllowed, UnsafeUrlError } from '../events/url-safety';
import {
    requestWithValidatedRedirects,
    type ValidatedAxiosResponse,
} from '../util/validated-axios';
import { DvrError } from './dvr-channel-key';
import type { HlsByteRange } from './dvr-hls-parser';

const URL_POLICY = { allowPrivateNetworks: true } as const;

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
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        throw new DvrError(
            DVR_ERROR_CODES.UNSUPPORTED_STREAM_FORMAT,
            'Only HTTP and HTTPS streams are supported'
        );
    }
    if (/\.mpd(?:$|\?)/i.test(parsed.pathname + parsed.search)) {
        throw new DvrError(
            DVR_ERROR_CODES.UNSUPPORTED_STREAM_FORMAT,
            'DASH (.mpd) streams are not supported'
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

export async function openDvrStreamRequest(
    url: string,
    headers: Record<string, string>,
    inactivityMs: number,
    signal: AbortSignal
): Promise<ValidatedAxiosResponse<Readable>> {
    await validateStreamUrl(url);
    return requestWithValidatedRedirects<Readable>(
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
        text:
            typeof response.data === 'string'
                ? response.data
                : String(response.data ?? ''),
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
