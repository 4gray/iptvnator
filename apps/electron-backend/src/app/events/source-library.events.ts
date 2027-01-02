import { app, ipcMain } from 'electron';
import {
    libraryTarget,
    sameLibrary,
    verifyLibrary,
} from '@iptvnator/shared/interfaces';
import { SOURCE_SYNC_LIBRARIES } from '@iptvnator/shared/interfaces/ipc-commands';
import { normalizeSourceServerUrl } from '@iptvnator/shared/interfaces/source-definition';
import {
    hasSessionToken,
    readSourceServerConfig,
    removeLibrary,
    saveSourceServerConfig,
    sourceServerToken,
    storedLibraries,
    sourceLibraryRevision,
} from '../services/source-server-config';
import {
    getHostedServerAccessCode,
    HOSTED_SERVER_LOCAL_URL,
} from '../services/hosted-server-session';
import { discoverSourceServers } from '../services/source-server-discovery';
import { handleBridgeInvoke } from './bridge-invoke-handler';
import type { SourceServerTransport } from './source-server-transport';
import type { sourceServerRequest } from './source-sync.events';

export function librarySummary(
    item: ReturnType<typeof storedLibraries>[number]
) {
    return {
        apiUrl: item.apiUrl,
        instanceId: item.instanceId,
        name: item.name,
        hasToken: !!(
            item.encryptedToken ||
            hasSessionToken(item) ||
            getHostedServerAccessCode(item)
        ),
    };
}

export function registerLibraryEvents(
    request: typeof sourceServerRequest,
    prepareRestart: () => void | Promise<void>,
    transport: SourceServerTransport
): void {
    ipcMain.on(SOURCE_SYNC_LIBRARIES, (event) => {
        try {
            event.returnValue = storedLibraries().map(librarySummary);
        } catch {
            event.returnValue = [];
        }
    });
    async function restart() {
        await prepareRestart();
        app.relaunch();
        app.exit();
    }
    handleBridgeInvoke(ipcMain, 'sourceSyncDiscover', () =>
        discoverSourceServers()
    );
    handleBridgeInvoke(ipcMain, 'sourceSyncLibrary', async (_event, change) => {
        if (!['inspect', 'remove', 'save', 'select'].includes(change.action))
            throw new Error('SOURCE_SYNC.REQUEST_FAILED');
        const revision = sourceLibraryRevision();
        const entries = storedLibraries();
        const previous = libraryTarget(entries, change);
        const active = readSourceServerConfig();
        const editingActive = sameLibrary(active, previous);
        if (change.action === 'remove' && previous) {
            removeLibrary(previous);
            if (editingActive) await restart();
            return null;
        }
        const { apiUrl } = change;
        if (
            apiUrl !== previous?.apiUrl &&
            normalizeSourceServerUrl(apiUrl) !== apiUrl
        )
            throw new Error('SOURCE_SYNC.URL_INVALID');
        const hosted =
            !!previous?.hosted &&
            apiUrl === previous.apiUrl &&
            apiUrl === HOSTED_SERVER_LOCAL_URL + '/api';
        const ensureCurrent = () => {
            if (
                revision !== sourceLibraryRevision() ||
                JSON.stringify(entries) !== JSON.stringify(storedLibraries())
            )
                throw new Error('SOURCE_SYNC.SELECTION_CHANGED');
        };
        const checkingActive = active?.apiUrl === apiUrl;
        const result = await verifyLibrary(
            change,
            () => {
                ensureCurrent();
                return previous ? sourceServerToken(previous) : '';
            },
            (connection, token) => {
                if (
                    checkingActive &&
                    connection &&
                    !sameLibrary(active, connection)
                ) {
                    // Concurrent requests must re-probe before the replacement inventory arrives.
                    transport.invalidate();
                }
                return request(
                    apiUrl,
                    token ?? '',
                    { operation: connection ? 'list' : 'instance' },
                    connection?.instanceId ??
                        (hosted ? previous?.instanceId : undefined),
                    hosted
                );
            }
        ).catch((error) => {
            if (checkingActive) transport.invalidate();
            throw error;
        });
        if (change.action !== 'inspect') {
            ensureCurrent();
            const activate = editingActive || change.action === 'select';
            saveSourceServerConfig(
                {
                    ...result.connection,
                    hosted,
                    name: change.name ?? previous?.name,
                },
                result.token,
                previous,
                activate
            );
            if (activate && !sameLibrary(active, result.connection))
                await restart();
        }
        return result.count;
    });
}
