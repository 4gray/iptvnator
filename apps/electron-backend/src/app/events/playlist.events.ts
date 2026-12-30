/**
 * This module is responsible on handling all the inter process communications
 * between the frontend to the electron backend.
 */

import { app, dialog, ipcMain, WebContents } from 'electron';
import { createLogger, redactSensitiveData } from '@iptvnator/shared/logging';
import { writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'url';
import { Worker } from 'worker_threads';
import {
    AUTO_UPDATE_PLAYLISTS,
    PLAYLIST_CANCEL_REFRESH,
    PLAYLIST_REFRESH,
    PLAYLIST_REFRESH_CANCELLED_RESULT_TYPE,
    PLAYLIST_REFRESH_EVENT,
    ElectronBridgeTrustOptions,
    ElectronBridgePlaylistFetchOptions,
    Playlist,
    PlaylistRefreshCancelledResult,
    PlaylistRefreshEvent,
    PlaylistRefreshPayload,
    PlaylistRefreshTextResult,
    summarizeAutoUpdateOutcomes,
} from '@iptvnator/shared/interfaces';
import { resolveWorkerRuntimeBootstrap } from '../workers/worker-runtime-paths';
import { readProxyMode, readResolvedProxy } from '../services/proxy-config';
import type {
    PlaylistRefreshWorkerMessage,
    PlaylistRefreshWorkerResponseMessage,
} from '../workers/playlist-refresh.worker.types';
import { autoUpdatePlaylists } from './playlist-auto-update';
import {
    BACKGROUND_PLAYLIST_FETCH_TIMEOUT_MS,
    derivePlaylistTitleFromFilePath,
    fetchPlaylistFromFile,
    fetchPlaylistFromUrl,
} from './playlist-source';
import { PlaylistWriteAuthorizer } from './playlist-write-authorization';
import { createM3uImportPerformanceCapture } from './playlist-import-performance';
import { isPerformanceCaptureEnabled } from '../services/debug-trace';
import { handleBridgeInvoke } from './bridge-invoke-handler';

const logger = createLogger('Playlists');

export default class PlaylistEvents {
    static bootstrapPlaylistEvents(): Electron.IpcMain {
        return ipcMain;
    }
}

const playlistWriteAuthorizer = new PlaylistWriteAuthorizer();

/** A refreshed playlist, as text when the page asked for it. */
type Outcome = Playlist | PlaylistRefreshTextResult;

type ActivePlaylistRefresh = {
    cancel: () => Promise<void>;
};

const activePlaylistRefreshes = new Map<string, ActivePlaylistRefresh>();

function resolvePlaylistRefreshWorker(): Worker {
    const bootstrap = resolveWorkerRuntimeBootstrap({
        isPackaged: app.isPackaged,
        workerFilename: 'playlist-refresh.worker.js',
        developmentWorkerDir: __dirname + '/workers',
        resourcesPath: (process as NodeJS.Process & { resourcesPath?: string })
            .resourcesPath,
        appPath: app.getAppPath(),
    });

    return new Worker(pathToFileURL(bootstrap.workerPath), {
        workerData: {
            nativeModuleSearchPaths: bootstrap.nativeModuleSearchPaths,
            // The worker cannot reach the proxy store (no safeStorage), so the
            // resolved proxy and the mode are handed over at spawn (issue #153).
            // The mode lets the worker force direct in `off` even when a
            // HTTP(S)_PROXY environment variable is set and no manual proxy
            // resolves (point 6).
            manualProxy: readResolvedProxy() ?? undefined,
            proxyMode: readProxyMode(),
        },
    });
}

function emitPlaylistRefreshEvent(
    sender: WebContents,
    event: PlaylistRefreshEvent
): void {
    if (sender.isDestroyed()) {
        return;
    }

    sender.send(PLAYLIST_REFRESH_EVENT, event);
}

function createPlaylistRefreshError(error: {
    message: string;
    name?: string;
    stack?: string;
}): Error {
    const workerError = new Error(error.message);
    workerError.name = error.name || 'PlaylistRefreshWorkerError';
    workerError.stack = error.stack || workerError.stack;
    return workerError;
}

handleBridgeInvoke(
    ipcMain,
    'fetchPlaylistByUrl',
    async (
        event,
        url,
        title?: string,
        options?: ElectronBridgePlaylistFetchOptions
    ) => {
        try {
            const performanceCapture = createM3uImportPerformanceCapture({
                enabled: isPerformanceCaptureEnabled(),
            });
            return await fetchPlaylistFromUrl(url, title, {
                performanceCapture,
                userAgent: options?.userAgent,
                trustedInsecureTlsHosts: options?.trustedInsecureTlsHosts,
                timeoutMs:
                    options?.background === true
                        ? BACKGROUND_PLAYLIST_FETCH_TIMEOUT_MS
                        : undefined,
            });
        } catch (error) {
            logger.error(
                'Error fetching playlist:',
                redactSensitiveData(error)
            );
            throw error;
        }
    }
);

handleBridgeInvoke(
    ipcMain,
    'updatePlaylistFromFilePath',
    async (event, filePath, title) => {
        try {
            return await fetchPlaylistFromFile(filePath, title);
        } catch (error) {
            logger.error('Error reading playlist from file:', error);
            throw error;
        }
    }
);

handleBridgeInvoke(ipcMain, 'openPlaylistFromFile', async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog({
        properties: ['openFile'],
        filters: [
            { name: 'Playlists', extensions: ['m3u', 'm3u8', 'pls', 'txt'] },
            { name: 'All Files', extensions: ['*'] },
        ],
    });

    if (canceled || filePaths.length === 0) {
        logger.info('User canceled file open dialog.');
        return null;
    }

    const filePath = filePaths[0];

    try {
        const title = derivePlaylistTitleFromFilePath(filePath);

        return await fetchPlaylistFromFile(filePath, title);
    } catch (error) {
        logger.error('Error reading or parsing the file:', error);
        throw new Error('Failed to process the selected file.', {
            cause: error,
        });
    }
});

handleBridgeInvoke(
    ipcMain,
    'autoUpdatePlaylists',
    async (
        event,
        playlists: Playlist[],
        options?: ElectronBridgeTrustOptions
    ) => {
        logger.info(`Auto-updating ${playlists.length} playlist(s)...`);

        const result = await autoUpdatePlaylists(playlists, {
            trustedInsecureTlsHosts: options?.trustedInsecureTlsHosts,
        });
        const summary = summarizeAutoUpdateOutcomes(result.outcomes);

        logger.info(
            `Auto-update completed: ${summary.updated} updated, ${summary.failed} failed, ${summary.skipped} skipped`
        );
        return result;
    }
);

ipcMain.handle(
    PLAYLIST_REFRESH,
    async (event, payload: PlaylistRefreshPayload) => {
        const worker = resolvePlaylistRefreshWorker();

        return await new Promise<Outcome | PlaylistRefreshCancelledResult>(
            (resolve, reject) => {
                let cleanupPromise: Promise<void> | null = null;
                let lastPhase: PlaylistRefreshEvent['phase'] = payload.url
                    ? 'fetching'
                    : 'reading-file';
                let settled = false;

                const cleanup = (): Promise<void> => {
                    cleanupPromise ??= (async () => {
                        activePlaylistRefreshes.delete(payload.operationId);
                        worker.removeAllListeners();
                        await worker.terminate().catch(() => undefined);
                    })();
                    return cleanupPromise;
                };

                const cancel = async (): Promise<void> => {
                    if (settled) {
                        return;
                    }
                    settled = true;

                    try {
                        worker.postMessage({
                            type: 'cancel',
                            operationId: payload.operationId,
                        });
                    } catch {
                        // Termination below is authoritative even if cooperative
                        // cancellation cannot be delivered.
                    }

                    await cleanup();
                    emitPlaylistRefreshEvent(event.sender, {
                        operationId: payload.operationId,
                        playlistId: payload.playlistId,
                        phase: lastPhase,
                        status: 'cancelled',
                    });
                    resolve({
                        operationId: payload.operationId,
                        type: PLAYLIST_REFRESH_CANCELLED_RESULT_TYPE,
                    });
                };

                const activeRefresh: ActivePlaylistRefresh = { cancel };
                activePlaylistRefreshes.set(payload.operationId, activeRefresh);

                worker.on(
                    'message',
                    async (message: PlaylistRefreshWorkerMessage<Outcome>) => {
                        if (settled) {
                            return;
                        }

                        if (message.type === 'ready') {
                            worker.postMessage({
                                type: 'request',
                                payload,
                            });
                            return;
                        }

                        if (message.type === 'event') {
                            lastPhase = message.event.phase ?? lastPhase;
                            emitPlaylistRefreshEvent(
                                event.sender,
                                message.event
                            );
                            return;
                        }

                        settled = true;
                        await cleanup();

                        const response =
                            message as PlaylistRefreshWorkerResponseMessage<Outcome>;
                        if (response.success && response.result) {
                            resolve(response.result);
                            return;
                        }

                        reject(
                            createPlaylistRefreshError(
                                response.error ?? {
                                    message:
                                        'Playlist refresh worker request failed',
                                }
                            )
                        );
                    }
                );

                worker.on('error', async (error) => {
                    if (settled) {
                        return;
                    }
                    settled = true;
                    await cleanup();
                    reject(error);
                });

                worker.on('exit', async (code) => {
                    if (settled) {
                        return;
                    }

                    settled = true;
                    await cleanup();
                    reject(
                        new Error(
                            code === 0
                                ? 'Playlist refresh worker exited unexpectedly'
                                : `Playlist refresh worker stopped with exit code ${code}`
                        )
                    );
                });
            }
        );
    }
);

ipcMain.handle(
    PLAYLIST_CANCEL_REFRESH,
    async (_event, operationId: string): Promise<{ success: boolean }> => {
        const activeRefresh = activePlaylistRefreshes.get(operationId);
        if (!activeRefresh) {
            return { success: false };
        }

        await activeRefresh.cancel();

        return { success: true };
    }
);

handleBridgeInvoke(
    ipcMain,
    'saveFileDialog',
    async (event, defaultPath, filters) => {
        try {
            const { canceled, filePath } = await dialog.showSaveDialog({
                defaultPath,
                filters: filters || [{ name: 'All Files', extensions: ['*'] }],
            });

            if (canceled || !filePath) {
                return null;
            }

            playlistWriteAuthorizer.authorize(event.sender.id, filePath);
            return filePath;
        } catch (error) {
            logger.error('Error showing save dialog:', error);
            throw error;
        }
    }
);

handleBridgeInvoke(ipcMain, 'writeFile', async (event, filePath, content) => {
    let normalizedPath: string;
    try {
        normalizedPath = playlistWriteAuthorizer.consume(
            event.sender.id,
            filePath
        );
    } catch (error) {
        logger.error('Blocked unauthorized write-file path:', filePath);
        throw error;
    }
    try {
        await writeFile(normalizedPath, content, 'utf-8');
        return { success: true };
    } catch (error) {
        logger.error('Error writing file:', error);
        throw error;
    }
});
