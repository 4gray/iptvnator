import { hasLunaBus, lunaCall } from './luna';
import { webOsDeviceServiceUri } from './device-service';
import { readNativeLibraryReply } from './native-library-fetch';

/** Only for narrowly allowlisted native OAuth endpoints, never arbitrary provider URLs. */
export async function secureFetch(
    address: string,
    init: RequestInit = {},
    origin = new URL(address).origin,
    timeout = 30000
): Promise<Response> {
    const signal = init.signal ?? new AbortController().signal;
    if (signal.aborted) throw new DOMException('Cancelled.', 'AbortError');
    if (!hasLunaBus())
        return fetch(address, {
            ...init,
            credentials: 'omit',
            redirect: 'error',
            cache: 'no-store',
        });
    const headers: Record<string, string> = {};
    (init.headers === undefined
        ? new Headers()
        : new Headers(init.headers)
    ).forEach((value, name) => {
        headers[name] = value;
    });
    if (init.body != null && typeof init.body !== 'string')
        throw new Error('Unsupported secure request body.');
    const reply = await lunaCall(
        webOsDeviceServiceUri().replace(/\/start$/, '/secureRequest'),
        {
            origin,
            url: address,
            method: init.method ?? 'GET',
            headers,
            body: init.body ?? undefined,
        },
        signal,
        timeout
    );
    if (signal.aborted) throw new DOMException('Cancelled.', 'AbortError');
    if (reply?.returnValue !== true || typeof reply.status !== 'number')
        throw new Error('Secure TV authorization service unavailable.');
    const body = reply.reply
        ? await readNativeLibraryReply(reply.reply, signal, 'secureReply')
        : reply.body;
    if (typeof body !== 'string') throw new Error('Invalid secure response.');
    return new Response([204, 205, 304].includes(reply.status) ? null : body, {
        status: reply.status,
        headers: reply.headers as Record<string, string>,
    });
}
export async function securePkce(signal: AbortSignal) {
    const reply = await lunaCall(
        webOsDeviceServiceUri().replace(/\/start$/, '/pkce'),
        {},
        signal,
        5000
    );
    const key = /^[A-Za-z0-9_-]{43}$/;
    if (
        reply?.returnValue !== true ||
        typeof reply.verifier !== 'string' ||
        !key.test(reply.verifier) ||
        typeof reply.challenge !== 'string' ||
        !key.test(reply.challenge)
    )
        throw new Error('Could not generate secure TV pairing proof.');
    return { verifier: reply.verifier, challenge: reply.challenge };
}
