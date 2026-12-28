import {
    DB_WORKER_OPERATIONS,
    DbWorkerOperation,
    MAIN_DISPATCHED_DB_WORKER_OPERATIONS,
} from '../workers/database-worker.types';
import {
    APP_MENU_OPEN,
    EMBEDDED_MPV_SET_PICTURE_ADJUSTMENTS,
    EMBEDDED_MPV_SET_VIDEO_FIT,
    APP_UPDATE_CHECK,
    APP_UPDATE_DOWNLOAD,
    APP_UPDATE_GET_RELEASE_NOTES,
    APP_UPDATE_GET_STATUS,
    APP_UPDATE_INSTALL,
    APP_UPDATE_STATUS_CHANGED,
    ACKNOWLEDGE_PLAYLIST_OPEN_REQUEST,
    ANNOUNCE_PLAYLIST_OPEN_LISTENER,
    OPEN_FILE,
    WINDOW_BACK_REQUESTED,
} from '@iptvnator/shared/interfaces';
import type {
    DownloadMetadataSnapshot,
    ElectronBridgeApi,
} from '@iptvnator/shared/interfaces';
import {
    dbPreloadCases,
    epgPreloadCases,
    operationId,
} from './main.preload.spec-data';

type ExposedElectronApi = ElectronBridgeApi &
    Record<string, (...args: unknown[]) => unknown>;

type MockIpcRenderer = {
    invoke: jest.Mock;
    on: jest.Mock;
    off: jest.Mock;
    send: jest.Mock;
    sendSync: jest.Mock;
};

let mockExposedApi: ExposedElectronApi | null;
let mockIpcRenderer: MockIpcRenderer;
let mockGetPathForFile: jest.Mock;
let mockWebFrame: { getZoomLevel: jest.Mock; setZoomLevel: jest.Mock };
let mockDocumentListeners: Map<string, () => void>;

function getExposedApi(): ExposedElectronApi {
    if (!mockExposedApi) {
        throw new Error('Expected preload API to be exposed');
    }

    return mockExposedApi;
}

function callExposedApiMethod(
    api: ExposedElectronApi,
    method: string,
    args: unknown[]
): unknown {
    const callableApi = api as Record<string, (...args: unknown[]) => unknown>;
    return callableApi[method](...args);
}

describe('main preload DB IPC contract', () => {
    beforeEach(async () => {
        jest.resetModules();
        mockExposedApi = null;
        mockGetPathForFile = jest.fn();
        mockIpcRenderer = {
            invoke: jest.fn().mockResolvedValue({ success: true }),
            on: jest.fn(),
            off: jest.fn(),
            send: jest.fn(),
            sendSync: jest.fn().mockReturnValue(1.5),
        };
        mockWebFrame = {
            getZoomLevel: jest.fn().mockReturnValue(0),
            setZoomLevel: jest.fn(),
        };
        // The preload defers webFrame.setZoomLevel to DOMContentLoaded; the
        // jest environment is node, so stand in for the parsing document.
        mockDocumentListeners = new Map();
        (globalThis as { document?: unknown }).document = {
            readyState: 'loading',
            addEventListener: (event: string, listener: () => void) =>
                mockDocumentListeners.set(event, listener),
        };

        jest.doMock('electron', () => ({
            contextBridge: {
                exposeInMainWorld: jest.fn(
                    (_name: string, api: ExposedElectronApi) => {
                        mockExposedApi = api;
                    }
                ),
            },
            ipcRenderer: mockIpcRenderer,
            webFrame: mockWebFrame,
            webUtils: {
                getPathForFile: mockGetPathForFile,
            },
        }));

        await import('./main.preload');
    });

    afterEach(() => {
        jest.dontMock('electron');
        delete (globalThis as { document?: unknown }).document;
    });

    it.each(['original', 'crop', 'stretch'] as const)(
        'forwards %s fit through the typed preload IPC',
        async (mode) => {
            mockIpcRenderer.invoke.mockResolvedValueOnce(null);
            await expect(
                getExposedApi().setEmbeddedMpvVideoFit('fit-session', mode)
            ).resolves.toBeNull();
            expect(mockIpcRenderer.invoke).toHaveBeenCalledWith(
                EMBEDDED_MPV_SET_VIDEO_FIT,
                'fit-session',
                mode
            );
        }
    );

    it('forwards picture adjustments through the typed preload IPC', async () => {
        mockIpcRenderer.invoke.mockResolvedValueOnce(null);
        const values = {
            brightness: 10,
            contrast: 0,
            saturation: 0,
            gamma: 0,
            hue: 0,
        };
        await expect(
            getExposedApi().setEmbeddedMpvPictureAdjustments?.(
                'picture-session',
                values
            )
        ).resolves.toBeNull();
        expect(mockIpcRenderer.invoke).toHaveBeenCalledWith(
            EMBEDDED_MPV_SET_PICTURE_ADJUSTMENTS,
            'picture-session',
            values
        );
    });

    it('requests the persisted zoom level synchronously and applies it at DOMContentLoaded', () => {
        // Through webFrame (temporary zoom) so the app's pushState routing
        // under file:// cannot reset it, and only once the document is parsed:
        // an earlier webFrame.setZoomLevel leaves a hidden Linux/Windows
        // window without ready-to-show (issue #1109).
        expect(mockIpcRenderer.sendSync).toHaveBeenCalledWith(
            'WINDOW:GET_ZOOM_LEVEL'
        );
        expect(mockWebFrame.setZoomLevel).not.toHaveBeenCalled();
        expect(mockExposedApi).not.toBeNull();

        mockDocumentListeners.get('DOMContentLoaded')?.();

        expect(mockWebFrame.setZoomLevel).toHaveBeenCalledWith(1.5);
        expect(mockIpcRenderer.send).toHaveBeenCalledWith(
            'WINDOW:ZOOM_LEVEL_APPLIED'
        );
    });

    it('steps the zoom shortcuts through webFrame without any IPC', () => {
        // Same frame-bound temporary zoom as the restore: a main-process
        // setZoomLevel would write the per-URL entry the app's file://
        // routing resets (issue #1109).
        mockWebFrame.getZoomLevel.mockReturnValue(1);
        mockIpcRenderer.invoke.mockClear();
        mockIpcRenderer.send.mockClear();

        expect(mockExposedApi?.adjustZoomLevel('in')).toBe(1.5);
        expect(mockWebFrame.setZoomLevel).toHaveBeenCalledWith(1.5);

        expect(mockExposedApi?.adjustZoomLevel('reset')).toBe(0);
        expect(mockWebFrame.setZoomLevel).toHaveBeenCalledWith(0);

        expect(mockIpcRenderer.invoke).not.toHaveBeenCalled();
        expect(mockIpcRenderer.send).not.toHaveBeenCalled();
    });

    it('uses the saved connection IPC contract for reading, reconnecting and forgetting', async () => {
        const api = getExposedApi();
        const saved = {
            apiUrl: 'https://nas.test/api',
            instanceId: 'saved-instance',
            hasToken: true,
        };
        mockIpcRenderer.sendSync.mockReturnValueOnce(saved);
        expect(api.sourceSyncSavedConnection?.()).toEqual(saved);
        expect(mockIpcRenderer.sendSync).toHaveBeenLastCalledWith(
            'SOURCE_SYNC:SAVED_CONNECTION'
        );

        mockIpcRenderer.sendSync.mockReturnValueOnce([saved]);
        expect(api.sourceSyncLibraries?.()).toEqual([saved]);
        expect(mockIpcRenderer.sendSync).toHaveBeenLastCalledWith(
            'SOURCE_SYNC:LIBRARIES'
        );
        const change = {
            action: 'inspect' as const,
            apiUrl: saved.apiUrl,
            previous: saved,
        };
        await api.sourceSyncLibrary?.(change);
        expect(mockIpcRenderer.invoke).toHaveBeenLastCalledWith(
            'SOURCE_SYNC:LIBRARY',
            change
        );
        await api.sourceSyncLocalCount?.();
        expect(mockIpcRenderer.invoke).toHaveBeenLastCalledWith(
            'DB_GET_STANDALONE_SOURCES',
            true
        );

        await api.sourceSyncConfigure?.(
            saved.apiUrl,
            '',
            true,
            saved.instanceId
        );
        expect(mockIpcRenderer.invoke).toHaveBeenLastCalledWith(
            'SOURCE_SYNC:CONFIGURE',
            saved.apiUrl,
            '',
            true,
            saved.instanceId
        );

        await api.sourceSyncForget?.();
        expect(mockIpcRenderer.invoke).toHaveBeenLastCalledWith(
            'SOURCE_SYNC:FORGET'
        );
    });

    it('covers every worker-backed DB operation exposed by the preload bridge', () => {
        const workerChannels = dbPreloadCases
            .map((contractCase) => contractCase.channel)
            .filter(
                (channel): channel is DbWorkerOperation =>
                    channel !== 'DB_CANCEL_OPERATION' &&
                    DB_WORKER_OPERATIONS.includes(channel as DbWorkerOperation)
            );

        expect(new Set(workerChannels)).toEqual(
            new Set(
                DB_WORKER_OPERATIONS.filter(
                    (operation) =>
                        !MAIN_DISPATCHED_DB_WORKER_OPERATIONS.includes(operation)
                )
            )
        );
    });

    it.each(['0', '1'])(
        'advertises compact history according to the temporary kill switch (%s)',
        async (flag) => {
            const key = 'IPTVNATOR_DISABLE_COMPACT_M3U_HISTORY';
            const previous = process.env[key];
            try {
                process.env[key] = flag;
                jest.resetModules();
                await import('./main.preload');
                expect(getExposedApi().compactM3uHistoryEnabled).toBe(
                    flag !== '1'
                );
            } finally {
                if (previous === undefined) delete process.env[key];
                else process.env[key] = previous;
            }
        }
    );

    it.each(['0', '1'])('advertises compact favorites according to the temporary kill switch (%s)', async (flag) => {
        const previous = process.env['IPTVNATOR_DISABLE_COMPACT_M3U_FAVORITES'];
        try {
            process.env['IPTVNATOR_DISABLE_COMPACT_M3U_FAVORITES'] = flag;
            jest.resetModules();
            await import('./main.preload');
            expect(getExposedApi().compactM3uFavoritesEnabled).toBe(flag !== '1');
        } finally {
            if (previous === undefined) delete process.env['IPTVNATOR_DISABLE_COMPACT_M3U_FAVORITES'];
            else process.env['IPTVNATOR_DISABLE_COMPACT_M3U_FAVORITES'] = previous;
        }
    });

    it.each(['0', '1'])(
        'advertises the two-part playlist read according to the temporary kill switch (%s)',
        async (flag) => {
            const key = 'IPTVNATOR_DISABLE_PLAYLIST_SPLIT_READ';
            const previous = process.env[key];
            try {
                process.env[key] = flag;
                jest.resetModules();
                await import('./main.preload');
                expect(getExposedApi().splitPlaylistReadEnabled).toBe(
                    flag !== '1'
                );
            } finally {
                if (previous === undefined) delete process.env[key];
                else process.env[key] = previous;
            }
        }
    );

    it.each(['0', '1'])(
        'advertises the playlist save as text according to the temporary kill switch (%s)',
        async (flag) => {
            const key = 'IPTVNATOR_DISABLE_PLAYLIST_TEXT_WRITE';
            const previous = process.env[key];
            try {
                process.env[key] = flag;
                jest.resetModules();
                await import('./main.preload');
                expect(getExposedApi().textPlaylistWriteEnabled).toBe(
                    flag !== '1'
                );
            } finally {
                if (previous === undefined) delete process.env[key];
                else process.env[key] = previous;
            }
        }
    );

    it.each(['0', '1'])(
        'advertises the M3U refresh as text according to the temporary kill switch (%s)',
        async (flag) => {
            const key = 'IPTVNATOR_DISABLE_PLAYLIST_TEXT_REFRESH';
            const previous = process.env[key];
            try {
                process.env[key] = flag;
                jest.resetModules();
                await import('./main.preload');
                expect(getExposedApi().textPlaylistRefreshEnabled).toBe(
                    flag !== '1'
                );
            } finally {
                if (previous === undefined) delete process.env[key];
                else process.env[key] = previous;
            }
        }
    );

    it.each(['0', '1'])(
        'advertises the Xtream list read as text according to the temporary kill switch (%s)',
        async (flag) => {
            const key = 'IPTVNATOR_DISABLE_XTREAM_LIST_TEXT_READ';
            const previous = process.env[key];
            try {
                process.env[key] = flag;
                jest.resetModules();
                await import('./main.preload');
                expect(getExposedApi().xtreamContentTextReadEnabled).toBe(
                    flag !== '1'
                );
            } finally {
                if (previous === undefined) delete process.env[key];
                else process.env[key] = previous;
            }
        }
    );

    it('advertises the guarded Xtream startup refresh protocol', () => {
        expect(getExposedApi().xtreamStartupRefreshVersion).toBe(1);
    });

    it.each(dbPreloadCases)(
        '$method invokes $channel with the expected arguments',
        async ({ method, args, channel, forwardedArgs }) => {
            const api = getExposedApi();

            await callExposedApiMethod(api, method, args);

            expect(mockIpcRenderer.invoke).toHaveBeenLastCalledWith(
                channel,
                ...forwardedArgs
            );
        }
    );

    it.each(epgPreloadCases)(
        '$method invokes $channel with the expected arguments',
        async ({ method, args, channel, forwardedArgs }) => {
            const api = getExposedApi();

            await callExposedApiMethod(api, method, args);

            expect(mockIpcRenderer.invoke).toHaveBeenLastCalledWith(
                channel,
                ...forwardedArgs
            );
        }
    );

    it('forwards explicit Origin separately from credentials and Referer', async () => {
        const api = getExposedApi();
        await api.setUserAgent(
            undefined,
            'https://referer.example/watch',
            'https://stream.example/live.m3u8',
            undefined,
            'https://explicit.example'
        );
        expect(mockIpcRenderer.invoke).toHaveBeenLastCalledWith(
            'set-user-agent',
            undefined,
            'https://referer.example/watch',
            'https://stream.example/live.m3u8',
            undefined,
            'https://explicit.example'
        );
    });

    it('forwards scoped user-agent override arguments', async () => {
        const api = getExposedApi();

        await api.setUserAgent(
            'ChannelAgent/1.0',
            'https://portal.example/referrer',
            'https://stream.example/live.m3u8'
        );

        expect(mockIpcRenderer.invoke).toHaveBeenLastCalledWith(
            'set-user-agent',
            'ChannelAgent/1.0',
            'https://portal.example/referrer',
            'https://stream.example/live.m3u8',
            undefined,
            undefined
        );
    });

    it('flags the release of a scoped playback', async () => {
        const api = getExposedApi();

        await api.setUserAgent(
            undefined,
            undefined,
            'https://stream.example/live.m3u8',
            undefined,
            undefined,
            true
        );

        expect(mockIpcRenderer.invoke).toHaveBeenLastCalledWith(
            'set-user-agent',
            undefined,
            undefined,
            'https://stream.example/live.m3u8',
            undefined,
            undefined,
            true
        );
    });

    it('forwards scoped stream credentials alongside the header override', async () => {
        const api = getExposedApi();

        await api.setUserAgent(
            'ChannelAgent/1.0',
            'https://portal.example/referrer',
            'https://stream.example/live.m3u8',
            {
                authorization: 'Bearer TOKEN',
                cookie: 'mac=00%3A1A%3A79%3A00%3A00%3A01',
            }
        );

        expect(mockIpcRenderer.invoke).toHaveBeenLastCalledWith(
            'set-user-agent',
            'ChannelAgent/1.0',
            'https://portal.example/referrer',
            'https://stream.example/live.m3u8',
            {
                authorization: 'Bearer TOKEN',
                cookie: 'mac=00%3A1A%3A79%3A00%3A00%3A01',
            },
            undefined
        );
    });

    it('opens the fixed application menu without renderer payloads', async () => {
        await getExposedApi().showApplicationMenu?.();
        expect(mockIpcRenderer.invoke).toHaveBeenCalledWith(APP_MENU_OPEN);
    });

    it('exposes app update commands and status events through the typed bridge', async () => {
        const api = getExposedApi();
        const callback = jest.fn();
        const status = {
            currentVersion: '0.22.0',
            latestVersion: '0.23.0',
            manualDownloadUrl:
                'https://github.com/4gray/iptvnator/releases/latest',
            status: 'available',
            supportedSelfUpdate: true,
        };

        await api.getAppUpdateStatus();
        await api.checkForAppUpdate();
        await api.downloadAppUpdate();
        await api.installAppUpdate();
        await api.getAppUpdateReleaseNotes({
            direction: 'previous',
            version: 'v0.23.0',
        });
        const unsubscribe = api.onAppUpdateStatusChange(callback);
        const handler = mockIpcRenderer.on.mock.calls.at(-1)?.[1];

        handler({}, status);
        unsubscribe();

        expect(mockIpcRenderer.invoke).toHaveBeenCalledWith(
            APP_UPDATE_GET_STATUS
        );
        expect(mockIpcRenderer.invoke).toHaveBeenCalledWith(APP_UPDATE_CHECK);
        expect(mockIpcRenderer.invoke).toHaveBeenCalledWith(
            APP_UPDATE_DOWNLOAD
        );
        expect(mockIpcRenderer.invoke).toHaveBeenCalledWith(APP_UPDATE_INSTALL);
        expect(mockIpcRenderer.invoke).toHaveBeenCalledWith(
            APP_UPDATE_GET_RELEASE_NOTES,
            {
                direction: 'previous',
                version: 'v0.23.0',
            }
        );
        expect(mockIpcRenderer.on).toHaveBeenCalledWith(
            APP_UPDATE_STATUS_CHANGED,
            expect.any(Function)
        );
        expect(callback).toHaveBeenCalledWith(status);
        expect(mockIpcRenderer.off).toHaveBeenCalledWith(
            APP_UPDATE_STATUS_CHANGED,
            handler
        );
    });

    it('exposes the playlist open-request announcement and push channel', async () => {
        const api = getExposedApi();
        const callback = jest.fn();
        const request = {
            fileName: 'weekend.m3u',
            filePath: '/home/user/weekend.m3u',
            requestId: 'playlist-open-1',
        };

        await api.announcePlaylistOpenListener();
        await api.acknowledgePlaylistOpenRequest(request.requestId);
        const unsubscribe = api.onPlaylistOpenRequest(callback);
        const handler = mockIpcRenderer.on.mock.calls.at(-1)?.[1];

        handler({}, request);
        unsubscribe();

        expect(mockIpcRenderer.invoke).toHaveBeenCalledWith(
            ANNOUNCE_PLAYLIST_OPEN_LISTENER
        );
        expect(mockIpcRenderer.invoke).toHaveBeenCalledWith(
            ACKNOWLEDGE_PLAYLIST_OPEN_REQUEST,
            'playlist-open-1'
        );
        expect(mockIpcRenderer.on).toHaveBeenCalledWith(
            OPEN_FILE,
            expect.any(Function)
        );
        expect(callback).toHaveBeenCalledWith(request);
        expect(mockIpcRenderer.off).toHaveBeenCalledWith(OPEN_FILE, handler);
    });

    it('forwards only the known window Back gesture sources', () => {
        const api = getExposedApi();
        const callback = jest.fn();

        const unsubscribe = api.onWindowBackRequested(callback);
        const handler = mockIpcRenderer.on.mock.calls.at(-1)?.[1];

        handler({}, 'app-command');
        handler({}, 'swipe');
        handler({}, 'browser-forward');
        handler({}, { source: 'swipe' });
        unsubscribe();

        expect(mockIpcRenderer.on).toHaveBeenCalledWith(
            WINDOW_BACK_REQUESTED,
            expect.any(Function)
        );
        expect(callback.mock.calls).toEqual([['app-command'], ['swipe']]);
        expect(mockIpcRenderer.off).toHaveBeenCalledWith(
            WINDOW_BACK_REQUESTED,
            handler
        );
    });

    it('forwards request-scoped DB operation events and unregisters the listener', () => {
        const api = getExposedApi();
        const callback = jest.fn();
        const event = {
            operationId,
            operation: 'save-content',
            status: 'progress',
            current: 5,
            total: 10,
        };

        const unsubscribe = api.onDbOperationEvent(callback) as () => void;
        const handler = mockIpcRenderer.on.mock.calls.find(
            ([channel]) => channel === 'DB_OPERATION_EVENT'
        )![1];

        handler({}, event);

        expect(mockIpcRenderer.on).toHaveBeenCalledWith(
            'DB_OPERATION_EVENT',
            expect.any(Function)
        );
        expect(callback).toHaveBeenCalledWith(event);

        unsubscribe();

        expect(mockIpcRenderer.off).toHaveBeenCalledWith(
            'DB_OPERATION_EVENT',
            handler
        );
    });

    it('preserves a structured playlist cancellation result across the context bridge', async () => {
        const api = getExposedApi();
        const payload = {
            operationId: 'playlist-refresh-cancelled',
            playlistId: 'playlist-1',
            title: 'Large playlist',
            url: 'http://127.0.0.1/large.m3u',
        };
        const cancelledResult = {
            operationId: payload.operationId,
            type: 'playlist-refresh-cancelled',
        } as const;
        mockIpcRenderer.invoke.mockResolvedValueOnce(cancelledResult);

        await expect(api.refreshPlaylist(payload)).resolves.toEqual(
            cancelledResult
        );
        expect(mockIpcRenderer.invoke).toHaveBeenLastCalledWith(
            'PLAYLIST:REFRESH',
            payload
        );
    });

    it('forwards download metadata updates with the download id', async () => {
        const api = getExposedApi();
        const metadataSnapshot: DownloadMetadataSnapshot = {
            version: 1,
            language: 'en',
            mediaKind: 'movie',
            title: 'Offline title',
        };

        await api.downloadsUpdateMetadata(42, metadataSnapshot);

        expect(mockIpcRenderer.invoke).toHaveBeenLastCalledWith(
            'DOWNLOADS_UPDATE_METADATA',
            42,
            metadataSnapshot
        );
    });

    it('keeps the legacy save-content progress bridge scoped to progress events', () => {
        const api = getExposedApi();
        const callback = jest.fn();

        api.onDbSaveContentProgress(callback);
        const handler = mockIpcRenderer.on.mock.calls.find(
            ([channel]) => channel === 'DB_OPERATION_EVENT'
        )![1];

        handler({}, { operation: 'delete-playlist', status: 'progress' });
        handler({}, { operation: 'save-content', status: 'started' });
        handler(
            {},
            {
                operation: 'save-content',
                status: 'progress',
                current: 25,
                increment: 5,
            }
        );

        expect(callback).toHaveBeenCalledTimes(1);
        expect(callback).toHaveBeenCalledWith(5);

        api.removeDbSaveContentProgress();

        expect(mockIpcRenderer.off).toHaveBeenCalledWith(
            'DB_OPERATION_EVENT',
            handler
        );
    });
});
