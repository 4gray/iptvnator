import {
    libraryTarget,
    sameLibrary,
    verifyLibrary,
    type SavedSourceServerConnection,
    type SourceLibraryChange,
    type SourceServerConnection,
} from '@iptvnator/shared/interfaces';
import {
    CONNECTION_KEY,
    DISABLED_KEY,
    invalidateSourceVerification,
    sourceConnection,
    pairedBrowserTokenKey,
    parseSourceConnection,
    readBrowserSourceToken,
    tokenKey,
} from './source-connection';
import {
    readSavedBrowserSourceConnection,
    removeBrowserSourceToken,
} from './source-browser-settings';
import { rejectSourceInstance } from './source-authorization';

export const LIBRARIES_KEY = 'iptvnator:source-libraries';
type Server = SourceServerConnection & { name?: string };

function activeServer() {
    const raw = localStorage.getItem(CONNECTION_KEY);
    return raw ? parseSourceConnection(raw) : null;
}

function browserServers(): Server[] {
    const saved: Server[] = JSON.parse(
        localStorage.getItem(LIBRARIES_KEY) ?? '[]'
    );
    const servers = saved.map((item) => ({
        ...parseSourceConnection(JSON.stringify(item)),
        name: typeof item.name === 'string' ? item.name : undefined,
    }));
    // Include installations predating the list, runtime discovery and pairing.
    const current = activeServer() ?? readSavedBrowserSourceConnection();
    if (
        current &&
        !current.instanceId.startsWith('pending:') &&
        !servers.some((server) => sameLibrary(server, current))
    ) {
        return [
            { apiUrl: current.apiUrl, instanceId: current.instanceId },
            ...servers.filter((server) => server.apiUrl !== current.apiUrl),
        ];
    }
    return servers;
}

export function sourceLibraries(): SavedSourceServerConnection[] {
    if (window.electron?.sourceSyncLibraries)
        return window.electron.sourceSyncLibraries();
    return browserServers().map((server) => {
        let hasToken = false;
        try {
            hasToken = !!readBrowserSourceToken(server);
        } catch {
            // Denied tab storage still allows removing an address.
        }
        return { ...server, hasToken };
    });
}

function selectionSnapshot() {
    return JSON.stringify(
        [CONNECTION_KEY, DISABLED_KEY, LIBRARIES_KEY].map((key) =>
            localStorage.getItem(key)
        )
    );
}

export async function changeSourceLibrary(
    change: SourceLibraryChange,
    expectedSelection?: SourceServerConnection | null
): Promise<number | null> {
    if (window.electron?.sourceSyncLibrary)
        return window.electron.sourceSyncLibrary(change);
    const snapshot = selectionSnapshot();
    const servers = browserServers();
    const previous = libraryTarget(servers, change);
    const active = activeServer();
    if (
        expectedSelection !== undefined &&
        (expectedSelection || active) &&
        !sameLibrary(expectedSelection, active)
    )
        throw new Error('SOURCE_SYNC.SELECTION_CHANGED');
    const editingActive = sameLibrary(previous, active);
    const replacesDisabled = sameLibrary(
        previous,
        readSavedBrowserSourceConnection()
    );
    const others = servers.filter((server) => server !== previous);
    if (change.action === 'remove' && previous) {
        localStorage.setItem(LIBRARIES_KEY, JSON.stringify(others));
        if (editingActive || replacesDisabled)
            localStorage.setItem(DISABLED_KEY, '1');
        if (editingActive) localStorage.removeItem(CONNECTION_KEY);
        removeBrowserSourceToken(previous);
        return null;
    }
    const ensureCurrent = () => {
        if (selectionSnapshot() !== snapshot)
            throw new Error('SOURCE_SYNC.SELECTION_CHANGED');
    };
    const selected = sourceConnection();
    let checkingReplacement = false;
    let refusal: number | undefined;
    const result = await verifyLibrary(
        change,
        () => {
            ensureCurrent();
            return previous ? (readBrowserSourceToken(previous) ?? '') : '';
        },
        async (connection, token) => {
            // Reject once at discovery. A late inventory failure must not undo a newer verification.
            if (
                connection &&
                connection.apiUrl === selected?.apiUrl &&
                !sameLibrary(connection, selected)
            ) {
                checkingReplacement = true;
                rejectSourceInstance(409, selected);
            }
            const response = await fetch(
                change.apiUrl + (connection ? '/v1/sources' : '/v1/instance'),
                {
                    redirect: 'error',
                    signal: AbortSignal.timeout(10000),
                    cache: 'no-store',
                    ...(connection
                        ? {
                              headers: {
                                  'X-IPTVnator-Instance-Id':
                                      connection.instanceId,
                                  ...(token
                                      ? { Authorization: 'Bearer ' + token }
                                      : {}),
                              },
                          }
                        : {}),
                }
            );
            const { status } = response;
            if (status === 401 || status === 403) refusal = status;
            else if (!connection && status !== 200 && status < 500)
                refusal = 409;
            if (status !== 200) return { status };
            const body = await response.json().catch((error) => {
                if (error instanceof SyntaxError) return null;
                throw error;
            });
            return { status, body };
        }
    ).catch((error) => {
        if (
            !checkingReplacement &&
            selected?.apiUrl === change.apiUrl &&
            selected === sourceConnection()
        ) {
            const key = error instanceof Error ? error.message : '';
            if (refusal) rejectSourceInstance(refusal, selected);
            else if (
                key === 'SOURCE_SYNC.SAVED_INSTANCE_CHANGED' ||
                key === 'SOURCE_SYNC.INCOMPATIBLE'
            )
                rejectSourceInstance(409, selected);
            else if (
                key !== 'SOURCE_SYNC.SELECTION_CHANGED' &&
                key !== 'SOURCE_SYNC.LOCKED'
            )
                invalidateSourceVerification();
        }
        throw error;
    });
    if (change.action === 'inspect') return result.count;
    ensureCurrent();
    persistVerifiedLibrary(
        change,
        result,
        previous,
        others,
        editingActive,
        replacesDisabled
    );
    return result.count;
}

function persistVerifiedLibrary(
    change: SourceLibraryChange,
    result: Awaited<ReturnType<typeof verifyLibrary>>,
    previous: Server | undefined,
    others: Server[],
    editingActive: boolean,
    replacesDisabled: boolean
) {
    const { connection, token } = result;
    const updated = {
        ...connection,
        name: change.name?.trim() ?? previous?.name,
    };
    const pairedKey = pairedBrowserTokenKey(connection);
    const paired = pairedKey && localStorage.getItem(pairedKey);
    if (
        previous &&
        !change.token &&
        sameLibrary(previous, connection) &&
        token !== (readBrowserSourceToken(previous) ?? '')
    )
        throw new Error('SOURCE_SYNC.SELECTION_CHANGED');
    saveLibraryRecord(
        updated,
        token,
        paired,
        others,
        editingActive || change.action === 'select',
        replacesDisabled
    );
    if (pairedKey && paired && paired !== token)
        localStorage.removeItem(pairedKey);
    if (previous && !sameLibrary(previous, connection))
        removeBrowserSourceToken(previous);
}

function saveLibraryRecord(
    updated: Server,
    token: string,
    paired: string | null,
    others: Server[],
    activate: boolean,
    replacesDisabled: boolean
) {
    const { apiUrl, instanceId } = updated;
    const connection = { apiUrl, instanceId };
    const key = tokenKey(connection);
    const original = sessionStorage.getItem(key);
    const list = localStorage.getItem(LIBRARIES_KEY);
    sessionStorage.setItem(key, paired === token ? '' : token);
    try {
        localStorage.setItem(
            LIBRARIES_KEY,
            JSON.stringify([...others, updated])
        );
        if (activate) {
            localStorage.setItem(CONNECTION_KEY, JSON.stringify(connection));
            localStorage.removeItem(DISABLED_KEY);
        } else if (replacesDisabled) {
            localStorage.setItem(DISABLED_KEY, JSON.stringify(connection));
        }
    } catch (error) {
        if (original === null) sessionStorage.removeItem(key);
        else sessionStorage.setItem(key, original);
        if (list === null) localStorage.removeItem(LIBRARIES_KEY);
        else localStorage.setItem(LIBRARIES_KEY, list);
        throw error;
    }
}
