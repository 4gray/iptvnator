import { createAppMenuListener } from './app-menu-listener';
import type {
    AppPlaylistSplitReadOptions,
    XtreamCatalogStateCondition,
    XtreamStartupRefreshCondition,
    ProxyConfig,
} from '@iptvnator/shared/interfaces';
import type { SourceProbeContext } from '@iptvnator/shared/interfaces';
import { createElectronBridgeInvokers } from '@iptvnator/shared/interfaces';
import { contextBridge, ipcRenderer, webFrame, webUtils } from 'electron';
import {
    APP_UPDATE_STATUS_CHANGED,
    OPEN_FILE,
    COUCH_HOME_PRESSED,
    COUCH_SET_ACTIVE,
    COUCH_START_DICTATION,
    COUCH_TUNE,
    COUCH_VOICE_PRESSED,
    WINDOW_BACK_REQUESTED,
    WINDOW_GET_ZOOM_LEVEL,
    WINDOW_ZOOM_LEVEL_APPLIED,
    SOURCE_SYNC_CONNECTION,
    SOURCE_SYNC_LIBRARIES,
    SOURCE_SYNC_LOCAL_SOURCES,
    SOURCE_SYNC_SAVED_CONNECTION,
    SOURCE_SYNC_RESUME,
} from '@iptvnator/shared/interfaces/ipc-commands';
import {
    attachEmbeddedMpvFrameView,
    detachEmbeddedMpvFrameView,
} from './embedded-mpv-frame-pump';
import {
    EMBEDDED_MPV_NATIVE_HIDDEN_RENDER_PAUSE_KILL_SWITCH_KEY,
    trackFrameVisibility,
    untrackFrameVisibility,
} from './embedded-mpv-frame-visibility';
import {
    createPreloadPerformanceCapture,
    toPreloadPerformanceTargetMethod,
} from './preload-performance-capture';
import {
    adjustFrameZoomLevel,
    applyPersistedZoomLevel,
} from './preload-zoom-level';
import {
    createXtreamPreloadPerformanceCapture,
    isXtreamPreloadPerformanceCaptureEnabled,
    toXtreamPreloadPerformanceTargetMethod,
} from './xtream-preload-performance-capture';
import type {
    ContentMetadataPatch,
    EmbeddedMpvBounds,
    EmbeddedMpvRecordingStartOptions,
    EmbeddedMpvSubtitleStyle,
    PlayerPictureAdjustments,
    EmbeddedMpvSession,
    EmbeddedMpvSupport,
    ElectronBridgeApi,
    CouchChannelRequest,
    ElectronBridgeBackGestureSource,
    ElectronBridgeAppUpdateStatus,
    ElectronBridgeDbOperationEvent,
    ElectronBridgeCurrentProgramsOptions,
    ElectronBridgeEpgAiringsRequest,
    ElectronBridgeSportsGuideRequest,
    ElectronBridgeEpgLookupOptions,
    ElectronBridgeEpgProgress,
    ElectronBridgePlayerError,
    ElectronBridgePlaylistInput,
    ElectronBridgePlaylistOpenRequest,
    ElectronBridgeXtreamDeferredLiveHistory,
    ElectronBridgeRemoteControlCommand,
    ElectronBridgeRemoteControlStatus,
    ElectronBridgeTrustOptions,
    ElectronBridgeWindowState,
    ExternalPlayerNavigationEvent,
    ExternalPlayerNavigationState,
    ExternalPlayerSession,
    GlobalSearchPaginationOptions,
    GlobalSearchResultSource,
    PlaybackPositionData,
    PlayerContentInfo,
    Playlist,
    PlaylistRefreshEvent,
    PlaylistRefreshPayload,
    PortalDebugEvent,
    ResolvedPortalPlayback,
    StreamProbeHeaders,
    VodSourcePin,
    XtreamCategory,
} from '@iptvnator/shared/interfaces';
import {
    DEBUG_TRACE_EVENT_CHANNEL,
    isPerformanceCaptureEnabled,
    isRendererApiTraceEnabled,
    roundTraceDuration,
    summarizeForTrace,
} from '../services/debug-trace';

const PORTAL_DEBUG_EVENT = 'PORTAL_DEBUG_EVENT';
const EXTERNAL_PLAYER_SESSION_UPDATE = 'EXTERNAL_PLAYER_SESSION_UPDATE';
const EXTERNAL_PLAYER_NAVIGATION = 'EXTERNAL_PLAYER_NAVIGATION';
const EMBEDDED_MPV_SESSION_UPDATE = 'EMBEDDED_MPV_SESSION_UPDATE';
const DB_OPERATION_EVENT = 'DB_OPERATION_EVENT';
const PLAYLIST_REFRESH_EVENT = 'PLAYLIST:REFRESH_EVENT';
const WINDOW_STATE_CHANGED = 'WINDOW:STATE_CHANGED';
const WINDOW_CLOSE_REQUESTED = 'WINDOW:CLOSE_REQUESTED';
const PLAYBACK_SET_KEEP_AWAKE = 'PLAYBACK:SET_KEEP_AWAKE';
const PARENTAL_LOCK_SET_STATE = 'PARENTAL_LOCK:SET_STATE';

const dbSaveContentProgressListeners = new Set<
    (
        event: Electron.IpcRendererEvent,
        data: ElectronBridgeDbOperationEvent
    ) => void
>();

const shouldTraceRendererApi = isRendererApiTraceEnabled();
const shouldCapturePerformance = isPerformanceCaptureEnabled();
const shouldCaptureXtreamPerformance =
    isXtreamPreloadPerformanceCaptureEnabled();
const preloadPerformanceCapture = createPreloadPerformanceCapture(
    shouldCapturePerformance,
    (channel, marker) => ipcRenderer.send(channel, marker)
);
const xtreamPreloadPerformanceCapture = shouldCaptureXtreamPerformance
    ? createXtreamPreloadPerformanceCapture(true, (channel, marker) =>
          ipcRenderer.send(channel, marker)
      )
    : null;

function emitRendererTrace(payload: {
    method: string;
    phase: 'start' | 'success' | 'error';
    args?: unknown;
    durationMs?: number;
    error?: unknown;
    result?: unknown;
}): void {
    if (!shouldTraceRendererApi) {
        return;
    }

    ipcRenderer.send(DEBUG_TRACE_EVENT_CHANNEL, payload);
}

function wrapElectronApi<T extends object>(api: T): T {
    if (!shouldTraceRendererApi && !shouldCapturePerformance) {
        return api;
    }

    return Object.fromEntries(
        Object.entries(api).map(([name, value]) => {
            const isPreloadPerformanceTarget =
                toPreloadPerformanceTargetMethod(name) !== null;
            const isXtreamPreloadPerformanceTarget =
                shouldCaptureXtreamPerformance &&
                toXtreamPreloadPerformanceTargetMethod(name) !== null;
            if (
                typeof value !== 'function' ||
                name.startsWith('on') ||
                name.startsWith('remove') ||
                (!shouldTraceRendererApi &&
                    !isPreloadPerformanceTarget &&
                    !isXtreamPreloadPerformanceTarget)
            ) {
                return [name, value];
            }

            const original = value as (...args: unknown[]) => unknown;

            return [
                name,
                (...args: unknown[]) => {
                    const startedAt = shouldTraceRendererApi
                        ? (globalThis.performance?.now?.() ?? Date.now())
                        : 0;
                    if (shouldTraceRendererApi) {
                        emitRendererTrace({
                            args: summarizeForTrace(args),
                            method: name,
                            phase: 'start',
                        });
                    }
                    const performanceCall = preloadPerformanceCapture.start(
                        name,
                        args
                    );
                    const xtreamPerformanceCall =
                        xtreamPreloadPerformanceCapture?.start(name, args) ??
                        null;

                    try {
                        const result = original(...args);

                        if (
                            result &&
                            typeof (result as PromiseLike<unknown>).then ===
                                'function'
                        ) {
                            return (result as Promise<unknown>)
                                .then((resolvedValue) => {
                                    if (shouldTraceRendererApi) {
                                        emitRendererTrace({
                                            durationMs: roundTraceDuration(
                                                (globalThis.performance?.now?.() ??
                                                    Date.now()) - startedAt
                                            ),
                                            method: name,
                                            phase: 'success',
                                            result: summarizeForTrace(
                                                resolvedValue
                                            ),
                                        });
                                    }
                                    preloadPerformanceCapture.success(
                                        performanceCall,
                                        resolvedValue
                                    );
                                    xtreamPreloadPerformanceCapture?.success(
                                        xtreamPerformanceCall
                                    );
                                    return resolvedValue;
                                })
                                .catch((error: unknown) => {
                                    if (shouldTraceRendererApi) {
                                        emitRendererTrace({
                                            durationMs: roundTraceDuration(
                                                (globalThis.performance?.now?.() ??
                                                    Date.now()) - startedAt
                                            ),
                                            error: summarizeForTrace(error),
                                            method: name,
                                            phase: 'error',
                                        });
                                    }
                                    preloadPerformanceCapture.error(
                                        performanceCall
                                    );
                                    xtreamPreloadPerformanceCapture?.error(
                                        xtreamPerformanceCall
                                    );
                                    throw error;
                                });
                        }

                        if (shouldTraceRendererApi) {
                            emitRendererTrace({
                                durationMs: roundTraceDuration(
                                    (globalThis.performance?.now?.() ??
                                        Date.now()) - startedAt
                                ),
                                method: name,
                                phase: 'success',
                                result: summarizeForTrace(result),
                            });
                        }
                        preloadPerformanceCapture.success(
                            performanceCall,
                            result
                        );
                        xtreamPreloadPerformanceCapture?.success(
                            xtreamPerformanceCall
                        );

                        return result;
                    } catch (error) {
                        if (shouldTraceRendererApi) {
                            emitRendererTrace({
                                durationMs: roundTraceDuration(
                                    (globalThis.performance?.now?.() ??
                                        Date.now()) - startedAt
                                ),
                                error: summarizeForTrace(error),
                                method: name,
                                phase: 'error',
                            });
                        }
                        preloadPerformanceCapture.error(performanceCall);
                        xtreamPreloadPerformanceCapture?.error(
                            xtreamPerformanceCall
                        );
                        throw error;
                    }
                },
            ];
        })
    ) as T;
}

const frameZoomPorts = {
    getZoomLevel: () => webFrame.getZoomLevel(),
    setZoomLevel: (level: number) => webFrame.setZoomLevel(level),
};

const electronApi: ElectronBridgeApi = {
    ...createElectronBridgeInvokers((channel, ...args) =>
        ipcRenderer.invoke(channel, ...args)
    ),
    onAppMenuAction: createAppMenuListener(ipcRenderer),
    sourceSyncConnection: () => {
        const result = ipcRenderer.sendSync(SOURCE_SYNC_CONNECTION);
        if (result?.error) throw new Error('SOURCE_SYNC.INCOMPATIBLE');
        return result;
    },
    sourceSyncSavedConnection: () =>
        ipcRenderer.sendSync(SOURCE_SYNC_SAVED_CONNECTION),
    sourceSyncLibraries: () => ipcRenderer.sendSync(SOURCE_SYNC_LIBRARIES),
    sourceSyncLocalCount: () =>
        ipcRenderer.invoke(SOURCE_SYNC_LOCAL_SOURCES, true),
    onSourceSyncResume: (callback) => {
        const handler = () => callback();
        ipcRenderer.on(SOURCE_SYNC_RESUME, handler);
        return () => ipcRenderer.removeListener(SOURCE_SYNC_RESUME, handler);
    },
    // Remote control channel change listener
    onChannelChange: (
        callback: (data: { direction: 'up' | 'down'; steps?: number }) => void
    ) => {
        const handler = (
            _event: Electron.IpcRendererEvent,
            data: { direction: 'up' | 'down'; steps?: number }
        ) => callback(data);
        ipcRenderer.on('CHANNEL_CHANGE', handler);
        return () => ipcRenderer.off('CHANNEL_CHANGE', handler);
    },
    onRemoteControlCommand: (
        callback: (data: ElectronBridgeRemoteControlCommand) => void
    ) => {
        const handler = (
            _event: Electron.IpcRendererEvent,
            data: ElectronBridgeRemoteControlCommand
        ) => callback(data);
        ipcRenderer.on('REMOTE_CONTROL_COMMAND', handler);
        return () => ipcRenderer.off('REMOTE_CONTROL_COMMAND', handler);
    },
    updateRemoteControlStatus: (status: ElectronBridgeRemoteControlStatus) => {
        ipcRenderer.send('REMOTE_CONTROL_STATUS_UPDATE', status);
    },
    // Player error listener
    onPlayerError: (callback: (data: ElectronBridgePlayerError) => void) => {
        ipcRenderer.on('player-error', (_event, data) => callback(data));
    },
    onPortalDebugEvent: (callback: (data: PortalDebugEvent) => void) => {
        const handler = (
            _event: Electron.IpcRendererEvent,
            data: PortalDebugEvent
        ) => callback(data);
        ipcRenderer.on(PORTAL_DEBUG_EVENT, handler);
        return () => ipcRenderer.off(PORTAL_DEBUG_EVENT, handler);
    },
    // EPG progress listener
    onEpgProgress: (callback: (data: ElectronBridgeEpgProgress) => void) => {
        ipcRenderer.on('EPG_PROGRESS_UPDATE', (_event, data) => callback(data));
    },
    // Playback position update listener - returns unsubscribe function
    onPlaybackPositionUpdate: (
        callback: (data: PlaybackPositionData) => void
    ) => {
        const handler = (
            _event: Electron.IpcRendererEvent,
            data: PlaybackPositionData
        ) => callback(data);
        ipcRenderer.on('playback-position-update', handler);
        return () => ipcRenderer.off('playback-position-update', handler);
    },
    onExternalPlayerNavigation: (
        callback: (data: ExternalPlayerNavigationEvent) => void
    ) => {
        const handler = (
            _event: Electron.IpcRendererEvent,
            data: ExternalPlayerNavigationEvent
        ) => callback(data);
        ipcRenderer.on(EXTERNAL_PLAYER_NAVIGATION, handler);
        return () => ipcRenderer.off(EXTERNAL_PLAYER_NAVIGATION, handler);
    },
    onExternalPlayerSessionUpdate: (
        callback: (data: ExternalPlayerSession) => void
    ) => {
        const handler = (
            _event: Electron.IpcRendererEvent,
            data: ExternalPlayerSession
        ) => callback(data);
        ipcRenderer.on(EXTERNAL_PLAYER_SESSION_UPDATE, handler);
        return () => ipcRenderer.off(EXTERNAL_PLAYER_SESSION_UPDATE, handler);
    },
    onEmbeddedMpvSessionUpdate: (
        callback: (data: EmbeddedMpvSession) => void
    ) => {
        const handler = (
            _event: Electron.IpcRendererEvent,
            data: EmbeddedMpvSession
        ) => callback(data);
        ipcRenderer.on(EMBEDDED_MPV_SESSION_UPDATE, handler);
        return () => ipcRenderer.off(EMBEDDED_MPV_SESSION_UPDATE, handler);
    },
    onDbOperationEvent: (
        callback: (data: ElectronBridgeDbOperationEvent) => void
    ) => {
        const handler = (
            _event: Electron.IpcRendererEvent,
            data: ElectronBridgeDbOperationEvent
        ) => callback(data);
        ipcRenderer.on(DB_OPERATION_EVENT, handler);
        return () => ipcRenderer.off(DB_OPERATION_EVENT, handler);
    },
    onPlaylistRefreshEvent: (
        callback: (data: PlaylistRefreshEvent) => void
    ) => {
        const handler = (
            _event: Electron.IpcRendererEvent,
            data: PlaylistRefreshEvent
        ) => callback(data);
        ipcRenderer.on(PLAYLIST_REFRESH_EVENT, handler);
        return () => ipcRenderer.off(PLAYLIST_REFRESH_EVENT, handler);
    },
    // DB save content progress listener
    onDbSaveContentProgress: (callback: (count: number) => void) => {
        const handler = (
            _event: Electron.IpcRendererEvent,
            data: ElectronBridgeDbOperationEvent
        ) => {
            if (
                data.operation !== 'save-content' ||
                data.status !== 'progress'
            ) {
                return;
            }

            callback(data.increment ?? data.current ?? 0);
        };

        dbSaveContentProgressListeners.add(handler);
        ipcRenderer.on(DB_OPERATION_EVENT, handler);
    },
    // Remove DB save content progress listener
    removeDbSaveContentProgress: () => {
        dbSaveContentProgressListeners.forEach((handler) => {
            ipcRenderer.off(DB_OPERATION_EVENT, handler);
        });
        dbSaveContentProgressListeners.clear();
    },
    platform: process.platform,
    // Set by getMainWindowWebPreferences from the main-process store.
    embeddedMpvSelectedAtLaunch: process.argv.includes(
        '--iptvnator-embedded-mpv-selected'
    ),
    xtreamStartupRefreshVersion: 1,
    onAppUpdateStatusChange: (
        callback: (status: ElectronBridgeAppUpdateStatus) => void
    ) => {
        const handler = (
            _event: Electron.IpcRendererEvent,
            status: ElectronBridgeAppUpdateStatus
        ) => callback(status);
        ipcRenderer.on(APP_UPDATE_STATUS_CHANGED, handler);
        return () => ipcRenderer.off(APP_UPDATE_STATUS_CHANGED, handler);
    },
    // Zoom shortcuts: same frame-bound webFrame route as the restore below;
    // synchronous, no IPC — persistence reads the level back in main.
    adjustZoomLevel: (action) => adjustFrameZoomLevel(frameZoomPorts, action),
    onWindowStateChange: (
        callback: (state: ElectronBridgeWindowState) => void
    ) => {
        const handler = (
            _event: Electron.IpcRendererEvent,
            state: ElectronBridgeWindowState
        ) => callback(state);
        ipcRenderer.on(WINDOW_STATE_CHANGED, handler);
        return () => ipcRenderer.off(WINDOW_STATE_CHANGED, handler);
    },
    onWindowBackRequested: (
        callback: (source: ElectronBridgeBackGestureSource) => void
    ) => {
        // Only the two known sources cross the bridge.
        const handler = (
            _event: Electron.IpcRendererEvent,
            source: unknown
        ) => {
            if (source === 'app-command' || source === 'swipe') {
                callback(source);
            }
        };
        ipcRenderer.on(WINDOW_BACK_REQUESTED, handler);
        return () => ipcRenderer.off(WINDOW_BACK_REQUESTED, handler);
    },
    tuneCouchChannel: (request: CouchChannelRequest) =>
        ipcRenderer.invoke(COUCH_TUNE, request),
    setCouchModeActive: (active: boolean) =>
        ipcRenderer.invoke(COUCH_SET_ACTIVE, active),
    onCouchHomePressed: (callback: () => void) => {
        const handler = () => callback();
        ipcRenderer.on(COUCH_HOME_PRESSED, handler);
        return () => ipcRenderer.off(COUCH_HOME_PRESSED, handler);
    },
    onCouchVoicePressed: (callback: () => void) => {
        const handler = () => callback();
        ipcRenderer.on(COUCH_VOICE_PRESSED, handler);
        return () => ipcRenderer.off(COUCH_VOICE_PRESSED, handler);
    },
    startCouchDictation: () => ipcRenderer.invoke(COUCH_START_DICTATION),
    onWindowCloseRequested: (callback: (requestId: number) => void) => {
        const handler = (
            _event: Electron.IpcRendererEvent,
            requestId: number
        ) => callback(requestId);
        ipcRenderer.on(WINDOW_CLOSE_REQUESTED, handler);
        return () => ipcRenderer.off(WINDOW_CLOSE_REQUESTED, handler);
    },
    setPlaybackKeepAwake: (active: boolean) =>
        ipcRenderer.invoke(PLAYBACK_SET_KEEP_AWAKE, active === true),
    setParentalLockState: (active: boolean) =>
        ipcRenderer.invoke(PARENTAL_LOCK_SET_STATE, active === true),
    onPlaylistOpenRequest: (
        callback: (request: ElectronBridgePlaylistOpenRequest) => void
    ) => {
        const handler = (
            _event: Electron.IpcRendererEvent,
            request: ElectronBridgePlaylistOpenRequest
        ) => callback(request);
        ipcRenderer.on(OPEN_FILE, handler);
        return () => ipcRenderer.off(OPEN_FILE, handler);
    },
    getPathForFile: (file: File) => webUtils.getPathForFile(file),
    setUserAgent: (
        userAgent?: string | null,
        referer?: string | null,
        scopeUrl?: string | null,
        credentials?: {
            authorization?: string | null;
            cookie?: string | null;
        } | null,
        origin?: string | null,
        release?: boolean
    ) =>
        ipcRenderer.invoke(
            'set-user-agent',
            userAgent,
            referer,
            scopeUrl,
            credentials,
            origin,
            ...(release === true ? [true] : [])
        ),
    openInMpv: (
        url: string,
        title: string,
        thumbnail: string,
        userAgent: string | undefined,
        referer?: string,
        origin?: string,
        contentInfo?: PlayerContentInfo,
        startTime?: number,
        headers?: Record<string, string>,
        launchId?: string,
        requestId?: string
    ): Promise<ExternalPlayerSession> =>
        ipcRenderer.invoke(
            'OPEN_MPV_PLAYER',
            url,
            title,
            thumbnail,
            userAgent,
            referer,
            origin,
            contentInfo,
            startTime,
            headers,
            launchId,
            requestId
        ),
    openInVlc: (
        url: string,
        title: string,
        thumbnail: string,
        userAgent: string | undefined,
        referer?: string,
        origin?: string,
        contentInfo?: PlayerContentInfo,
        startTime?: number,
        headers?: Record<string, string>,
        launchId?: string,
        requestId?: string
    ): Promise<ExternalPlayerSession> =>
        ipcRenderer.invoke(
            'OPEN_VLC_PLAYER',
            url,
            title,
            thumbnail,
            userAgent,
            referer,
            origin,
            contentInfo,
            startTime,
            headers,
            launchId,
            requestId
        ),
    requestExternalPlayerNext: (sessionId: string, launchId: string) =>
        ipcRenderer.invoke('REQUEST_EXTERNAL_PLAYER_NEXT', sessionId, launchId),
    requestExternalPlayerPrevious: (sessionId: string, launchId: string) =>
        ipcRenderer.invoke(
            'REQUEST_EXTERNAL_PLAYER_PREVIOUS',
            sessionId,
            launchId
        ),
    setExternalPlayerNavigationState: (
        sessionId: string,
        launchId: string,
        state: ExternalPlayerNavigationState
    ) =>
        ipcRenderer.invoke(
            'SET_EXTERNAL_PLAYER_NAVIGATION_STATE',
            sessionId,
            launchId,
            state
        ),
    closeExternalPlayerSession: (sessionId: string, exact?: boolean) =>
        ipcRenderer.invoke(
            'CLOSE_EXTERNAL_PLAYER_SESSION',
            sessionId,
            ...(exact ? [true] : [])
        ),
    listExternalPlayerSessions: (): Promise<ExternalPlayerSession[]> =>
        ipcRenderer.invoke('LIST_EXTERNAL_PLAYER_SESSIONS'),
    getEmbeddedMpvSupport: (): Promise<EmbeddedMpvSupport> =>
        ipcRenderer.invoke('EMBEDDED_MPV_SUPPORT'),
    prepareEmbeddedMpv: (): Promise<EmbeddedMpvSupport> =>
        ipcRenderer.invoke('EMBEDDED_MPV_PREPARE'),
    createEmbeddedMpvSession: (
        bounds: EmbeddedMpvBounds,
        title?: string,
        initialVolume?: number,
        subtitlesOff?: boolean,
        picture?: PlayerPictureAdjustments
    ): Promise<EmbeddedMpvSession> =>
        ipcRenderer
            .invoke(
                'EMBEDDED_MPV_CREATE_SESSION',
                bounds,
                title,
                initialVolume,
                subtitlesOff,
                picture
            )
            .then((session: EmbeddedMpvSession) => {
                // The native view draws into the window even while it is
                // hidden; a frame-copy pump re-tracks the session on attach.
                trackFrameVisibility(
                    session.id,
                    EMBEDDED_MPV_NATIVE_HIDDEN_RENDER_PAUSE_KILL_SWITCH_KEY
                );
                return session;
            }),
    loadEmbeddedMpvPlayback: (
        sessionId: string,
        playback: ResolvedPortalPlayback
    ): Promise<void> =>
        ipcRenderer.invoke('EMBEDDED_MPV_LOAD_PLAYBACK', sessionId, playback),
    setEmbeddedMpvBounds: (
        sessionId: string,
        bounds: EmbeddedMpvBounds
    ): Promise<void> =>
        ipcRenderer.invoke('EMBEDDED_MPV_SET_BOUNDS', sessionId, bounds),
    setEmbeddedMpvPaused: (
        sessionId: string,
        paused: boolean
    ): Promise<EmbeddedMpvSession | null> =>
        ipcRenderer.invoke('EMBEDDED_MPV_SET_PAUSED', sessionId, paused),
    seekEmbeddedMpv: (
        sessionId: string,
        seconds: number
    ): Promise<EmbeddedMpvSession | null> =>
        ipcRenderer.invoke('EMBEDDED_MPV_SEEK', sessionId, seconds),
    seekEmbeddedMpvBy: (
        sessionId: string,
        deltaSeconds: number
    ): Promise<EmbeddedMpvSession | null> =>
        ipcRenderer.invoke('EMBEDDED_MPV_SEEK_BY', sessionId, deltaSeconds),
    setEmbeddedMpvVolume: (
        sessionId: string,
        volume: number
    ): Promise<EmbeddedMpvSession | null> =>
        ipcRenderer.invoke('EMBEDDED_MPV_SET_VOLUME', sessionId, volume),
    setEmbeddedMpvAudioTrack: (
        sessionId: string,
        trackId: number
    ): Promise<EmbeddedMpvSession | null> =>
        ipcRenderer.invoke('EMBEDDED_MPV_SET_AUDIO_TRACK', sessionId, trackId),
    setEmbeddedMpvSubtitleTrack: (
        sessionId: string,
        trackId: number
    ): Promise<EmbeddedMpvSession | null> =>
        ipcRenderer.invoke(
            'EMBEDDED_MPV_SET_SUBTITLE_TRACK',
            sessionId,
            trackId
        ),
    addEmbeddedMpvSubtitle: (
        sessionId: string,
        filePath: string
    ): Promise<EmbeddedMpvSession | null> =>
        ipcRenderer.invoke('EMBEDDED_MPV_ADD_SUBTITLE', sessionId, filePath),
    setEmbeddedMpvSubtitleDelay: (
        sessionId: string,
        seconds: number
    ): Promise<EmbeddedMpvSession | null> =>
        ipcRenderer.invoke(
            'EMBEDDED_MPV_SET_SUBTITLE_DELAY',
            sessionId,
            seconds
        ),
    setEmbeddedMpvSubtitleStyle: (
        sessionId: string,
        style: EmbeddedMpvSubtitleStyle
    ): Promise<EmbeddedMpvSession | null> =>
        ipcRenderer.invoke('EMBEDDED_MPV_SET_SUBTITLE_STYLE', sessionId, style),
    selectEmbeddedMpvSubtitleFile: (): Promise<string | null> =>
        ipcRenderer.invoke('EMBEDDED_MPV_SELECT_SUBTITLE_FILE'),
    setEmbeddedMpvSpeed: (
        sessionId: string,
        speed: number
    ): Promise<EmbeddedMpvSession | null> =>
        ipcRenderer.invoke('EMBEDDED_MPV_SET_SPEED', sessionId, speed),
    setEmbeddedMpvPictureAdjustments: (
        sessionId: string,
        values: PlayerPictureAdjustments
    ): Promise<EmbeddedMpvSession | null> =>
        ipcRenderer.invoke(
            'EMBEDDED_MPV_SET_PICTURE_ADJUSTMENTS',
            sessionId,
            values
        ),
    setEmbeddedMpvAspect: (
        sessionId: string,
        aspect: string
    ): Promise<EmbeddedMpvSession | null> =>
        ipcRenderer.invoke('EMBEDDED_MPV_SET_ASPECT', sessionId, aspect),
    startEmbeddedMpvRecording: (
        sessionId: string,
        options: EmbeddedMpvRecordingStartOptions
    ): Promise<EmbeddedMpvSession | null> =>
        ipcRenderer.invoke('EMBEDDED_MPV_START_RECORDING', sessionId, options),
    stopEmbeddedMpvRecording: (
        sessionId: string
    ): Promise<EmbeddedMpvSession | null> =>
        ipcRenderer.invoke('EMBEDDED_MPV_STOP_RECORDING', sessionId),
    getEmbeddedMpvDefaultRecordingFolder: (): Promise<string> =>
        ipcRenderer.invoke('EMBEDDED_MPV_GET_DEFAULT_RECORDING_FOLDER'),
    selectEmbeddedMpvRecordingFolder: (): Promise<string | null> =>
        ipcRenderer.invoke('EMBEDDED_MPV_SELECT_RECORDING_FOLDER'),
    disposeEmbeddedMpvSession: (
        sessionId: string
    ): Promise<EmbeddedMpvSession | null> => {
        untrackFrameVisibility(sessionId);
        return ipcRenderer.invoke('EMBEDDED_MPV_DISPOSE_SESSION', sessionId);
    },
    attachEmbeddedMpvFrameView: (sessionId: string): Promise<boolean> =>
        attachEmbeddedMpvFrameView(sessionId),
    detachEmbeddedMpvFrameView: (sessionId?: string): void =>
        detachEmbeddedMpvFrameView(sessionId),
    fetchEpg: (urls: string[], options?: ElectronBridgeTrustOptions) =>
        ipcRenderer.invoke('FETCH_EPG', { url: urls, options }),
    getChannelPrograms: (
        channelId: string,
        options?: ElectronBridgeEpgLookupOptions
    ) => ipcRenderer.invoke('GET_CHANNEL_PROGRAMS', { channelId, options }),
    getCurrentProgramsBatch: (
        channelIds: string[],
        options?: ElectronBridgeCurrentProgramsOptions
    ) =>
        ipcRenderer.invoke('GET_CURRENT_PROGRAMS_BATCH', {
            channelIds,
            options,
        }),
    getEpgChannelMetadata: (
        channelIds: string[],
        options?: ElectronBridgeEpgLookupOptions
    ) =>
        ipcRenderer.invoke('EPG_GET_CHANNEL_METADATA', { channelIds, options }),
    forceFetchEpg: (url: string, options?: ElectronBridgeTrustOptions) =>
        ipcRenderer.invoke('EPG_FORCE_FETCH', { url, options }),
    cancelEpgFetch: (url: string, importId?: number) =>
        ipcRenderer.invoke(
            'EPG_CANCEL_FETCH',
            importId === undefined ? { url } : { url, importId }
        ),
    reconcileEpgSources: (urls: string[], epgEnabled?: boolean) =>
        ipcRenderer.invoke('EPG_RECONCILE_SOURCES', {
            urls,
            ...(epgEnabled === undefined ? {} : { epgEnabled }),
        }),
    clearEpgDataForSource: (sourceUrl: string) =>
        ipcRenderer.invoke('EPG_CLEAR_SOURCE', { sourceUrl }),
    checkEpgFreshness: (
        urls: string[],
        maxAgeHours?: number,
        includeOldestProgrammeStart?: boolean
    ) =>
        ipcRenderer.invoke('EPG_CHECK_FRESHNESS', {
            urls,
            maxAgeHours,
            includeOldestProgrammeStart,
        }),
    findEpgAirings: (request: ElectronBridgeEpgAiringsRequest) =>
        ipcRenderer.invoke('EPG_DB_FIND_AIRINGS', request),
    findSportsGuide: (request: ElectronBridgeSportsGuideRequest) =>
        ipcRenderer.invoke('EPG_DB_FIND_SPORTS_GUIDE', request),
    getEpgMapping: (channelKey: string) =>
        ipcRenderer.invoke('EPG_MAPPING_GET', { channelKey }),
    getEpgMappingsBatch: (channelKeys: string[]) =>
        ipcRenderer.invoke('EPG_MAPPING_GET_BATCH', { channelKeys }),
    setEpgMapping: (
        channelKey: string,
        epgChannelId: string,
        playlistId?: string
    ) =>
        ipcRenderer.invoke('EPG_MAPPING_SET', {
            channelKey,
            epgChannelId,
            playlistId,
        }),
    deleteEpgMapping: (channelKey: string) =>
        ipcRenderer.invoke('EPG_MAPPING_DELETE', { channelKey }),
    searchEpgChannels: (searchTerm: string, limit?: number) =>
        ipcRenderer.invoke('EPG_CHANNEL_SEARCH', { searchTerm, limit }),
    getProxyConfig: () => ipcRenderer.invoke('PROXY_GET'),
    setProxyConfig: (config: ProxyConfig) =>
        ipcRenderer.invoke('PROXY_SET', config),
    testProxyConfig: (config: ProxyConfig) =>
        ipcRenderer.invoke('PROXY_TEST', config),
    stalkerRequest: (payload: {
        probe?: SourceProbeContext;
        url: string;
        macAddress: string;
        params: Record<string, string>;
        token?: string;
        serialNumber?: string;
        requestId?: string;
        skipConnectionGuard?: boolean;
    }) => ipcRenderer.invoke('STALKER_REQUEST', payload),
    resetHostConnectivityGuard: (url: string) =>
        ipcRenderer.invoke('CONNECTIVITY_GUARD_RESET', { url }),
    xtreamRequest: (payload: {
        userAgent?: string;
        probe?: SourceProbeContext;
        connectionTest?: boolean;
        url: string;
        params: Record<string, string>;
        requestId?: string;
        sessionId?: string;
        suppressErrorLog?: boolean;
    }) => ipcRenderer.invoke('XTREAM_REQUEST', payload),
    xtreamProbeUrl: (url: string, method?: 'GET' | 'HEAD') =>
        ipcRenderer.invoke('XTREAM_PROBE_URL', { url, method }),
    probeStreamUrl: (
        url: string,
        method?: 'GET' | 'HEAD',
        headers?: StreamProbeHeaders
    ) => ipcRenderer.invoke('STREAM_PROBE_URL', { url, method, ...headers }),
    sniffStreamUrl: (url: string, headers?: StreamProbeHeaders) =>
        ipcRenderer.invoke('STREAM_SNIFF_URL', { url, ...headers }),
    textPlaylistRefreshEnabled:
        process.env['IPTVNATOR_DISABLE_PLAYLIST_TEXT_REFRESH'] !== '1',
    refreshPlaylist: (payload: PlaylistRefreshPayload) =>
        ipcRenderer.invoke('PLAYLIST:REFRESH', payload),
    cancelPlaylistRefresh: (operationId: string) =>
        ipcRenderer.invoke('PLAYLIST:CANCEL_REFRESH', operationId),
    // Database operations
    compactM3uFavoritesEnabled:
        process.env['IPTVNATOR_DISABLE_COMPACT_M3U_FAVORITES'] !== '1',
    compactM3uHistoryEnabled:
        process.env['IPTVNATOR_DISABLE_COMPACT_M3U_HISTORY'] !== '1',
    compactM3uMetadataEnabled:
        process.env['IPTVNATOR_DISABLE_COMPACT_M3U_METADATA'] !== '1',
    textPlaylistWriteEnabled:
        process.env['IPTVNATOR_DISABLE_PLAYLIST_TEXT_WRITE'] !== '1',
    dbUpsertAppPlaylist: (playlist: Playlist, _operationId?: string) =>
        ipcRenderer.invoke('DB_UPSERT_APP_PLAYLIST', playlist),
    splitPlaylistReadEnabled:
        process.env['IPTVNATOR_DISABLE_PLAYLIST_SPLIT_READ'] !== '1',
    xtreamContentTextReadEnabled:
        process.env['IPTVNATOR_DISABLE_XTREAM_LIST_TEXT_READ'] !== '1',
    dbGetAppPlaylist: (
        playlistId: string,
        _operationId?: string,
        options?: AppPlaylistSplitReadOptions
    ) =>
        options?.split === true
            ? ipcRenderer.invoke('DB_GET_APP_PLAYLIST', playlistId, {
                  split: true,
              })
            : ipcRenderer.invoke('DB_GET_APP_PLAYLIST', playlistId),
    dbUpdatePlaylist: (
        playlistId: string,
        updates: Partial<Playlist> | ElectronBridgePlaylistInput,
        condition?: XtreamStartupRefreshCondition
    ) =>
        ipcRenderer.invoke(
            'DB_UPDATE_PLAYLIST',
            playlistId,
            updates,
            ...(condition === undefined ? [] : [condition])
        ),
    dbDeleteXtreamContent: (
        playlistId: string,
        operationId?: string,
        contentTypes?: import('@iptvnator/shared/interfaces').XtreamContentType[],
        startupCondition?: XtreamStartupRefreshCondition,
        retainRows?: boolean
    ) =>
        ipcRenderer.invoke(
            'DB_DELETE_XTREAM_CONTENT',
            playlistId,
            operationId,
            ...(retainRows
                ? [contentTypes, startupCondition, true]
                : [
                      ...(contentTypes === undefined &&
                      startupCondition === undefined
                          ? []
                          : [contentTypes]),
                      ...(startupCondition === undefined
                          ? []
                          : [startupCondition]),
                  ])
        ),
    dbSaveCategories: (
        playlistId: string,
        categories: XtreamCategory[],
        type: string,
        hiddenCategoryXtreamIds?: number[],
        lockedCategoryXtreamIds?: number[],
        retainedCategoryIds?: [number, number][]
    ) =>
        ipcRenderer.invoke(
            'DB_SAVE_CATEGORIES',
            playlistId,
            categories,
            type,
            hiddenCategoryXtreamIds,
            lockedCategoryXtreamIds,
            ...(retainedCategoryIds ? ([retainedCategoryIds] as const) : [])
        ),
    dbUpdateCategoryVisibility: (
        categoryIds: number[],
        hidden: boolean,
        explicit?: boolean
    ) =>
        ipcRenderer.invoke(
            'DB_UPDATE_CATEGORY_VISIBILITY',
            categoryIds,
            hidden,
            ...(explicit === undefined ? [] : [explicit])
        ),
    dbGlobalSearch: (
        searchTerm: string,
        types: string[],
        excludeHidden?: boolean,
        sources?: GlobalSearchResultSource[],
        options?: GlobalSearchPaginationOptions
    ) => {
        if (sources?.length || options) {
            return ipcRenderer.invoke(
                'DB_GLOBAL_SEARCH',
                searchTerm,
                types,
                excludeHidden,
                sources,
                options
            );
        }

        return ipcRenderer.invoke(
            'DB_GLOBAL_SEARCH',
            searchTerm,
            types,
            excludeHidden
        );
    },
    // Favorites
    // Recently viewed (playlist-specific)
    dbGetRecentItems: (playlistId: string, options?: { all?: boolean }) =>
        ipcRenderer.invoke(
            'DB_GET_RECENT_ITEMS',
            playlistId,
            ...(options ? [options] : [])
        ),
    dbAddRecentItem: (
        contentId: number,
        playlistId: string,
        backdropUrl?: string,
        viewedAt?: string
    ) =>
        ipcRenderer.invoke(
            'DB_ADD_RECENT_ITEM',
            contentId,
            playlistId,
            backdropUrl,
            ...(viewedAt === undefined ? [] : [viewedAt])
        ),
    dbDeferXtreamLiveHistory: (
        playlistId: string,
        item: ElectronBridgeXtreamDeferredLiveHistory
    ) => ipcRenderer.invoke('DB_ADD_RECENT_ITEM', item, playlistId),
    dbGetContentByXtreamId: (
        xtreamId: number,
        playlistId: string,
        contentType?: 'live' | 'movie' | 'series',
        identity?: ContentMetadataPatch,
        categoryId?: number,
        excludeLocked?: boolean,
        fallbackToUniqueCategory?: boolean
    ) =>
        ipcRenderer.invoke(
            'DB_GET_CONTENT_BY_XTREAM_ID',
            xtreamId,
            playlistId,
            contentType,
            ...(fallbackToUniqueCategory
                ? [identity, categoryId, excludeLocked, true]
                : excludeLocked
                  ? [identity, categoryId, true]
                  : categoryId !== undefined
                    ? [identity, categoryId]
                    : identity
                      ? [identity]
                      : [])
        ),
    dbSetAppState: (
        key: string,
        value: string,
        condition?: XtreamCatalogStateCondition
    ) =>
        ipcRenderer.invoke(
            'DB_SET_APP_STATE',
            key,
            value,
            ...(condition === undefined ? [] : [condition])
        ),
    // TMDB metadata cache
    // VOD multi-source
    dbSetVodSourcePin: (
        pin: VodSourcePin,
        retireKeys?: string[],
        aliasKeys?: string[]
    ) =>
        ipcRenderer.invoke(
            'DB_SET_VOD_SOURCE_PIN',
            pin,
            retireKeys ?? [],
            aliasKeys ?? []
        ),
    // Playback Positions
    // Downloads
    onDownloadsUpdate: (callback: () => void) => {
        const handler = () => callback();
        ipcRenderer.on('DOWNLOADS_UPDATE_EVENT', handler);
        return () => ipcRenderer.off('DOWNLOADS_UPDATE_EVENT', handler);
    },
    // Live-TV recordings
    onRecordingsUpdate: (callback: () => void) => {
        const handler = () => callback();
        ipcRenderer.on('RECORDINGS_UPDATE_EVENT', handler);
        return () => ipcRenderer.off('RECORDINGS_UPDATE_EVENT', handler);
    },
};

// Restore the app zoom level (issue #1109). Must be webFrame (temporary,
// frame-bound zoom), not a main-process setZoomLevel: under file:// Chromium
// keys zoom by full URL, and the app's pushState routing would reset it on
// the next resize. Applied at DOMContentLoaded, never earlier — see
// preload-zoom-level.ts for the Linux/Windows ready-to-show trap.
applyPersistedZoomLevel({
    requestPersistedZoomLevel: () =>
        ipcRenderer.sendSync(WINDOW_GET_ZOOM_LEVEL),
    ...frameZoomPorts,
    whenDocumentParsed: (apply) => {
        if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', apply, {
                once: true,
            });
        } else {
            apply();
        }
    },
    notifyApplied: () => ipcRenderer.send(WINDOW_ZOOM_LEVEL_APPLIED),
});

contextBridge.exposeInMainWorld('electron', wrapElectronApi(electronApi));
