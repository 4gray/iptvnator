import {
    HOSTED_BROWSER_TOKEN_PREFIX,
    SOURCE_SERVER_CONNECTION_KEY as CONNECTION_KEY,
    SOURCE_SERVER_DISABLED_KEY as DISABLED_KEY,
    assertSourceInstance,
    type SourceServerConnection,
    type ServerInstanceInfo,
} from '@iptvnator/shared/interfaces';

export { CONNECTION_KEY, DISABLED_KEY };
const INCOMPATIBLE = 'SOURCE_SYNC.INCOMPATIBLE';
const OFFLINE = 'SOURCE_SYNC.OFFLINE';
let selected: SourceServerConnection | null = null;
let nativePairing: SourceServerConnection | null = null;
let readFailed = false;
let verificationEpoch = 0;
const verificationListeners = new Set<(epoch: number) => void>();

export const sourceConnection = () => selected;
export const sourceConnectionReadFailed = () => readFailed;
export function markSourceConnectionReadFailed(): void {
    readFailed = true;
}
export const sourceVerificationEpoch = () => verificationEpoch;
/** Lazy projections may observe revocation without importing Angular here. */
export function onSourceVerificationInvalidated(
    listener: (epoch: number) => void
): () => void {
    verificationListeners.add(listener);
    return () => verificationListeners.delete(listener);
}
export const sourceProfileName = () =>
    selected
        ? `iptvnator-server:${selected.instanceId}`
        : readFailed
          ? 'iptvnator-recovery'
          : 'iptvnator';
export const tokenKey = ({ apiUrl, instanceId }: SourceServerConnection) =>
    `iptvnator:server-token:${JSON.stringify([apiUrl, instanceId])}`;

export function pairedBrowserTokenKey(
    connection: SourceServerConnection
): string | null {
    return connection.apiUrl === `${location.origin}/api` &&
        !('HostedPairing' in window || 'HostedAccessApi' in window)
        ? HOSTED_BROWSER_TOKEN_PREFIX + connection.instanceId
        : null;
}

export function readBrowserSourceToken(
    connection: SourceServerConnection
): string | null {
    const pairedKey = pairedBrowserTokenKey(connection);
    return (
        (pairedKey && localStorage.getItem(pairedKey)) ||
        sessionStorage.getItem(tokenKey(connection))
    );
}

export function parseSourceConnection(raw: string): SourceServerConnection {
    const connection = JSON.parse(raw) as SourceServerConnection;
    if (
        typeof connection?.apiUrl !== 'string' ||
        typeof connection.instanceId !== 'string' ||
        !connection.instanceId
    )
        throw new Error(INCOMPATIBLE);
    const apiUrl = new URL(connection.apiUrl);
    if (
        !['http:', 'https:'].includes(apiUrl.protocol) ||
        apiUrl.username ||
        apiUrl.password ||
        apiUrl.search ||
        apiUrl.hash
    )
        throw new Error(INCOMPATIBLE);
    return {
        apiUrl: apiUrl.toString().replace(/\/$/, ''),
        instanceId: connection.instanceId,
    };
}

export { assertSourceInstance };

/** A verified native library is the default until the user selects another source API or disconnects source sync. */
function prefersBrowserSourceSelection(): boolean {
    try {
        const active = localStorage.getItem(CONNECTION_KEY);
        if (active)
            return (
                parseSourceConnection(active).apiUrl !==
                `${location.origin}/api`
            );
        const disabled = localStorage.getItem(DISABLED_KEY);
        if (!disabled) return false;
        try {
            // Older shells disconnected the paired API as a browser source. A fresh native pairing can reopen it.
            return (
                parseSourceConnection(disabled).apiUrl !==
                `${location.origin}/api`
            );
        } catch {
            return true; // Legacy or forgotten source selection disables discovery.
        }
    } catch {
        // A verified native instance can recover a malformed or unreadable browser selection.
        return false;
    }
}

/** Runs before Angular constructs storage or reads the source inventory. */
export async function prepareSourceConnection(
    runtimeBackendUrl?: string
): Promise<void> {
    selected = null;
    nativePairing = null;
    invalidateSourceVerification();
    readFailed = false;
    try {
        if (window.electron?.sourceSyncConnection) {
            selected = window.electron.sourceSyncConnection();
            return;
        }
        const nativeAccess = window as Window & {
            HostedAccessApi?: unknown;
            __iptvnatorHostedAccessInstance?: string;
        };
        const instanceId = nativeAccess.__iptvnatorHostedAccessInstance;
        const useNative =
            (nativeAccess.HostedAccessApi || 'HostedPairing' in window) &&
            !prefersBrowserSourceSelection();
        if (
            useNative &&
            nativeAccess.HostedAccessApi &&
            typeof instanceId === 'string' &&
            instanceId
        ) {
            selected = { apiUrl: `${location.origin}/api`, instanceId };
            return;
        }
        if (useNative && runtimeBackendUrl && 'HostedPairing' in window) {
            const previous = localStorage.getItem(CONNECTION_KEY);
            const disabled = localStorage.getItem(DISABLED_KEY);
            const paired = await import('./hosted-pairing-bridge')
                .then(({ restoreNativeHostedPairing }) =>
                    restoreNativeHostedPairing(runtimeBackendUrl)
                )
                .catch(() => null);
            if (
                paired &&
                localStorage.getItem(CONNECTION_KEY) === previous &&
                localStorage.getItem(DISABLED_KEY) === disabled
            ) {
                const { connection, token } = paired;
                sessionStorage.setItem(tokenKey(connection), token);
                localStorage.setItem(
                    CONNECTION_KEY,
                    JSON.stringify(connection)
                );
                localStorage.removeItem(DISABLED_KEY);
                selected = nativePairing = connection;
                return;
            }
        }
        const saved = localStorage.getItem(CONNECTION_KEY);
        if (saved) {
            selected = parseSourceConnection(saved);
            return;
        }
        if (!runtimeBackendUrl || localStorage.getItem(DISABLED_KEY)) return;
    } catch {
        readFailed = true;
        return;
    }
    // Runtime BACKEND_URL is already an API base (including a bare backend
    // in development); only manually entered app URLs gain /api.
    let apiUrl: string;
    try {
        const parsed = new URL(runtimeBackendUrl!, location.href);
        if (
            !['http:', 'https:'].includes(parsed.protocol) ||
            parsed.username ||
            parsed.password ||
            parsed.search ||
            parsed.hash
        )
            throw new Error('Invalid backend URL');
        apiUrl = parsed.toString().replace(/\/$/, '');
    } catch {
        readFailed = true;
        return;
    }
    // A configured same-instance deployment stays in server mode on later failures.
    try {
        const response = await fetch(`${apiUrl}/v1/instance`, {
            signal: AbortSignal.timeout(5000),
            redirect: 'error',
        });
        if (response.status === 404) return;
        if (!response.ok) throw new Error(OFFLINE);
        const instance = (await response.json()) as ServerInstanceInfo;
        if (instance.storage === 'none') return;
        assertSourceInstance(instance);
        selected = { apiUrl, instanceId: instance.instanceId! };
    } catch {
        selected = { apiUrl, instanceId: `pending:${apiUrl}` };
    }
    try {
        // Another tab may have connected or disconnected during discovery.
        if (
            localStorage.getItem(CONNECTION_KEY) ||
            localStorage.getItem(DISABLED_KEY)
        ) {
            await prepareSourceConnection();
            return;
        }
        localStorage.setItem(CONNECTION_KEY, JSON.stringify(selected));
    } catch {
        readFailed = true;
    }
}

export async function forgetNativeHostedPairing(): Promise<void> {
    if (!nativePairing || nativePairing !== selected) return;
    const pairing = nativePairing;
    const { forgetHostedPairing } = await import('./hosted-pairing-bridge');
    if (!(await forgetHostedPairing(pairing.instanceId)))
        throw new Error('SOURCE_SYNC.REQUEST_FAILED');
    if (nativePairing !== pairing) return;
    nativePairing = null;
}

export function invalidateSourceVerification(): void {
    verificationEpoch++;
    for (const listener of verificationListeners) {
        try {
            listener(verificationEpoch);
        } catch {
            // A failed observer cannot prevent revocation.
        }
    }
}

export function isSourceBackendRequest(url: string): boolean {
    if (!selected || window.electron?.sourceSyncConnection) return false;
    const target = new URL(url, location.href);
    const backend = new URL(selected.apiUrl);
    return (
        target.origin === backend.origin &&
        target.pathname.startsWith(`${backend.pathname.replace(/\/+$/, '')}/`)
    );
}
