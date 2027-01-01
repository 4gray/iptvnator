import { httpUrl } from '@iptvnator/tv/util';
import { lunaCall } from './luna';
export interface BackendInfo {
    url: string;
    pairing: boolean;
    auth: 'none' | 'token';
}
const INCOMPATIBLE = 'This address is not a compatible IPTVnator backend.';
export function backendUrl(value: string) {
    let url: URL;
    try {
        url = new URL(httpUrl(value));
    } catch (error) {
        // The URL parser's own TypeError reads "Invalid URL".
        throw error instanceof TypeError
            ? new Error(
                  'Enter the full backend address, starting with http:// or https://.'
              )
            : error;
    }
    if (url.search || url.hash)
        throw new Error('Use a backend address without query or fragment.');
    return url.href.replace(/\/$/, '');
}
export class BackendRequestError extends Error {
    constructor(
        message: string,
        readonly retryable: boolean
    ) {
        super(message);
    }
}
/** Caller cancellation stays an AbortError; other failures get a status a viewer can act on. */
function requestFailure(
    error: unknown,
    caller: AbortSignal,
    timedOut: boolean
) {
    if (caller.aborted) return error;
    if (typeof navigator !== 'undefined' && navigator.onLine === false)
        return new BackendRequestError(
            'This TV is offline. Check its network connection, then retry.',
            true
        );
    return new BackendRequestError(
        timedOut
            ? 'Backend did not respond in time. Check the address and that the server is running.'
            : 'Backend is unreachable. Check the address and that the server is running.',
        true
    );
}
export async function backendJson(
    url: string,
    signal: AbortSignal,
    init?: RequestInit,
    timeout = 4000
) {
    const abort = new AbortController();
    const cancel = () => abort.abort();
    signal.addEventListener('abort', cancel);
    if (signal.aborted) cancel();
    const timer = setTimeout(cancel, timeout);
    try {
        let response: Response;
        try {
            response = await fetch(url, {
                ...init,
                signal: abort.signal,
                cache: 'no-store',
                redirect: 'error',
            });
        } catch (error) {
            throw requestFailure(error, signal, abort.signal.aborted);
        }
        if (!response.ok)
            throw new BackendRequestError(
                response.status === 401
                    ? 'Enter a valid backend access token.'
                    : 'Backend request failed.',
                response.status === 429 || response.status >= 500
            );
        try {
            return await response.json();
        } catch (error) {
            throw abort.signal.aborted
                ? requestFailure(error, signal, true)
                : new Error(INCOMPATIBLE);
        }
    } finally {
        clearTimeout(timer);
        signal.removeEventListener('abort', cancel);
    }
}
/** No credentials during discovery. A responding web server alone is never a match. */
export async function identifyBackend(
    value: string,
    signal: AbortSignal,
    timeout = 4000
): Promise<BackendInfo> {
    const url = backendUrl(value);
    const info = await backendJson(
        `${url}/tv/connection`,
        signal,
        undefined,
        timeout
    );
    if (
        info?.service !== 'iptvnator' ||
        info.protocol !== 1 ||
        info.pairing !== true ||
        !['none', 'token'].includes(info.auth)
    )
        throw new Error(INCOMPATIBLE);
    return { url, pairing: true, auth: info.auth };
}
export async function checkBackend(
    value: string,
    token: string,
    signal: AbortSignal
): Promise<BackendInfo> {
    const info = await identifyBackend(value, signal);
    const response = await backendJson(
        `${info.url}/tv/connection/check`,
        signal,
        {
            headers: token ? { Authorization: `Bearer ${token}` } : {},
        }
    );
    if (response?.service !== 'iptvnator' || response.connected !== true)
        throw new Error('Backend API check failed.');
    return info;
}
interface Network {
    ipAddress?: string;
    netmask?: string;
    state?: string;
}
export async function localNetwork(
    signal: AbortSignal
): Promise<Network | undefined> {
    const status = await lunaCall(
        'luna://com.palm.connectionmanager/getStatus',
        { subscribe: false },
        signal
    );
    return [status?.wired, status?.wifi].find(
        (network): network is Network =>
            !!network &&
            typeof network === 'object' &&
            (network as Network).state === 'connected' &&
            !!(network as Network).ipAddress
    );
}
/**
 * Published ports, most likely first: the Docker app, its TV companion, then
 * a backend started by hand. The desktop-hosted server (4334) is left out on
 * purpose: it accepts paired devices only, and the TV app cannot pair yet.
 */
const DISCOVERY_PORTS = ['4333/api', '4335/api', '3333', '3335'];
const DISCOVERY_PARALLEL = 48;
const isPrivateIpv4 = ([first, second]: number[]) =>
    first === 10 ||
    (first === 172 && second >= 16 && second <= 31) ||
    (first === 192 && second === 168);
/** At most one RFC1918 /24, narrowed further for smaller subnets. Never scan public addresses. */
export function discoveryCandidates(network?: Network) {
    const candidates = DISCOVERY_PORTS.map(
        (port) => `http://iptvnator.local:${port}`
    );
    const ip = network?.ipAddress?.split('.').map(Number);
    const mask = network?.netmask?.split('.').map(Number);
    if (
        !ip ||
        ip.length !== 4 ||
        ip.some((v) => !Number.isInteger(v) || v < 0 || v > 255) ||
        !isPrivateIpv4(ip)
    )
        return candidates;
    if (
        !mask ||
        mask.length !== 4 ||
        mask.slice(0, 3).some((v) => v !== 255) ||
        ![0, 128, 192, 224, 240, 248, 252].includes(mask[3])
    )
        return candidates;
    const start = ip[3] & mask[3];
    const end = start + 255 - mask[3];
    const subnet = ip.slice(0, 3).join('.');
    for (const port of DISCOVERY_PORTS)
        for (let host = start + 1; host < end; host++)
            if (host !== ip[3])
                candidates.push(`http://${subnet}.${host}:${port}`);
    return candidates;
}
export async function discoverBackends(
    signal: AbortSignal,
    onFound: (info: BackendInfo) => void
) {
    const candidates = discoveryCandidates(await localNetwork(signal));
    let next = 0;
    const deadline = Date.now() + 55_000;
    await Promise.all(
        Array.from({ length: DISCOVERY_PARALLEL }, async () => {
            while (
                !signal.aborted &&
                Date.now() < deadline &&
                next < candidates.length
            ) {
                const candidate = candidates[next++];
                try {
                    const info = await identifyBackend(candidate, signal, 750);
                    if (!signal.aborted) onFound(info);
                } catch {
                    /* Other LAN services and absent hosts are not backends. */
                }
            }
        })
    );
}
