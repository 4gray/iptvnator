import { detectTvPlatform } from '@iptvnator/tv/util';
import { BackendRequestError } from './backend';
import { webOsDeviceServiceUri } from './device-service';
import { lunaCall, type LunaReply } from './luna';
type PairingAction = 'instance' | 'start' | 'complete';

/** C9 emits a literal null Origin; failed native startup must not bypass this lane. */
export function needsNativePairing(): boolean {
    const host =
        typeof window === 'undefined'
            ? undefined
            : (window as Window & {
                  __IPTVNATOR_LEGACY_FETCH__?: boolean;
                  PalmSystem?: object;
                  webOSSystem?: object;
                  tizen?: object;
              });
    return (
        !!host &&
        host.__IPTVNATOR_LEGACY_FETCH__ === true &&
        host.location.protocol === 'file:' &&
        !host.tizen &&
        (!!host.PalmSystem ||
            !!host.webOSSystem ||
            detectTvPlatform(host.navigator?.userAgent ?? '', false) ===
                'webos')
    );
}

export async function nativePairingJson(
    backend: string,
    action: PairingAction,
    signal: AbortSignal,
    instanceId?: string,
    claim?: { claimId?: unknown; claimSecret?: unknown },
    timeout = 30000
) {
    if (signal.aborted)
        throw new DOMException('Pairing cancelled.', 'AbortError');
    const reply = await lunaCall(
        webOsDeviceServiceUri().replace(/\/start$/, '/libraryPairing'),
        {
            backend,
            action,
            ...(instanceId ? { instanceId } : {}),
            ...(action === 'complete'
                ? { claimId: claim?.claimId, claimSecret: claim?.claimSecret }
                : {}),
        },
        signal,
        timeout
    );
    if (signal.aborted)
        throw new DOMException('Pairing cancelled.', 'AbortError');
    return decodeNativePairing(reply);
}

const transientNativeErrors = [
    'Native pairing connection failed.',
    'Native pairing request timed out.',
];
function nativePairingFailure(reply?: LunaReply) {
    const message = reply?.errorText;
    const safe = [
        ...transientNativeErrors,
        'Library identity changed.',
        'Invalid library identity.',
        'Invalid native pairing request.',
    ];
    return new BackendRequestError(
        typeof message === 'string' && safe.includes(message)
            ? message
            : 'Native pairing service unavailable. Restart the TV app and retry.',
        !reply ||
            (typeof message === 'string' &&
                transientNativeErrors.includes(message))
    );
}
function decodeNativePairing(reply?: LunaReply) {
    if (
        reply?.returnValue !== true ||
        typeof reply.status !== 'number' ||
        !Number.isInteger(reply.status) ||
        reply.status < 200 ||
        reply.status > 599
    )
        throw nativePairingFailure(reply);
    if (reply.status >= 300)
        throw new BackendRequestError(
            reply.status === 401
                ? 'Enter a valid backend access token.'
                : 'Backend request failed.',
            reply.status === 429 || reply.status >= 500
        );
    if (
        !reply.body ||
        typeof reply.body !== 'object' ||
        Array.isArray(reply.body)
    )
        throw new BackendRequestError(
            'Invalid native pairing response.',
            false
        );
    return reply.body as Record<string, unknown>;
}
