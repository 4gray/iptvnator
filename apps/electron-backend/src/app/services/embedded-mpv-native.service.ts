import {
    app,
    dialog,
    powerSaveBlocker,
    screen,
    type WebContents,
} from 'electron';
import { spawnSync } from 'child_process';
import {
    closeSync,
    existsSync,
    mkdirSync,
    openSync,
    readFileSync,
    unlinkSync,
} from 'fs';
import { createRequire } from 'module';
import path from 'path';
import App from '../app';
import {
    EmbeddedMpvAudioTrack,
    EmbeddedMpvBounds,
    EmbeddedMpvChapter,
    EmbeddedMpvCapabilities,
    EmbeddedMpvRecordingStartOptions,
    EmbeddedMpvRecordingState,
    EmbeddedMpvSession,
    EmbeddedMpvSessionStatus,
    EmbeddedMpvStreamStats,
    EmbeddedMpvSubtitleStyle,
    EmbeddedMpvSubtitleTrack,
    EmbeddedMpvEngine,
    EmbeddedMpvFrameSource,
    EmbeddedMpvSupport,
    EMBEDDED_MPV_FRAME_SOURCE_CHANGED,
    EMBEDDED_MPV_SESSION_UPDATE,
    ResolvedPortalPlayback,
    clampSubtitleDelay,
    normalizeSubtitleStyle,
    type PlayerPictureAdjustments,
} from '@iptvnator/shared/interfaces';
import { normalizePictureAdjustments } from '@iptvnator/shared/interfaces/picture-adjustments';
import { isExternalPlayerTraceEnabled, trace } from './debug-trace';
import { toNativeViewBounds } from './embedded-mpv-bounds.util';
import { embeddedMpvHlsRedirectMemory } from './embedded-mpv-hls-redirect';
import { embeddedMpvRecordingTracker } from './embedded-mpv-recording-tracker';
import {
    createEmbeddedMpvReconnectState,
    EmbeddedMpvReconnectCoordinator,
    EmbeddedMpvReconnectState,
} from './embedded-mpv-reconnect';
import type { EmbeddedMpvSessionOptions } from './embedded-mpv-session-options';
import {
    removeSessionOptionsDirectory,
    removeSessionOptionsFile,
    resolveSessionOptionsDirectory,
    resolveSessionOptionsRoot,
    sweepSessionOptionsFiles,
    writeSessionOptionsFile,
} from './embedded-mpv-session-options-file';
import { EmbeddedMpvFrameCopyAdapter } from './embedded-mpv-frame-copy.adapter';
import {
    EMBEDDED_MPV_FRAME_COPY_ENV,
    getFrameCopyRuntimeAvailability,
    getEmbeddedMpvAddonCandidatePaths,
    isFrameCopyRuntimeUsable,
    resolveFrameCopyHelperPath,
} from './embedded-mpv-frame-copy-platform.util';
import type { EmbeddedMpvFrameCopyRuntimeMode } from './embedded-mpv-frame-copy-runtime';
import { normalizeEmbeddedMpvChapters } from './embedded-mpv-chapters.util';
import {
    EMBEDDED_MPV_EXPERIMENT_ENV,
    isEmbeddedMpvFeatureEnabled,
} from './embedded-mpv-runtime-policy.util';
import { createLogger } from '@iptvnator/shared/logging';

const logger = createLogger('Embedded MPV');

export interface NativeEmbeddedMpvSessionSnapshot {
    status: EmbeddedMpvSessionStatus;
    positionSeconds: number;
    durationSeconds: number | null;
    volume: number;
    streamUrl: string;
    audioTracks?: EmbeddedMpvAudioTrack[];
    selectedAudioTrackId?: number | null;
    subtitleTracks?: EmbeddedMpvSubtitleTrack[];
    selectedSubtitleTrackId?: number | null;
    chapters?: EmbeddedMpvChapter[];
    playbackSpeed?: number;
    aspectOverride?: string;
    videoWidth?: number;
    videoHeight?: number;
    stats?: EmbeddedMpvStreamStats;
    recording?: EmbeddedMpvRecordingState;
    error?: string;
    /**
     * `engine` when the error is the engine's own failure (a render context
     * or a fatal libmpv log) rather than the stream's; absent means the
     * stream failed and a reload can help.
     */
    errorOrigin?: 'playback' | 'engine';
    /**
     * Session option keys libmpv refused at creation (macOS/Windows
     * native-view). Names only; the service warns once per session.
     */
    rejectedOptionKeys?: string[];
}

export interface NativeEmbeddedMpvAddon {
    isSupported(): boolean;
    createSession(
        windowHandle: Buffer,
        bounds: EmbeddedMpvBounds,
        title?: string,
        initialVolume?: number,
        /** `key=value` libmpv options applied after the engine's built-ins. */
        extraOptions?: string[],
        /**
         * Frame-copy only: render at the video's own size while no
         * subtitles are shown. The native-view addon ignores it.
         */
        renderAtVideoSize?: boolean
    ): string;
    loadPlayback(
        sessionId: string,
        playback: ResolvedPortalPlayback,
        /** Linux native-view spawns a new process on reconnect. */
        reconnectSubtitleTrackId?: number
    ): void;
    setBounds(sessionId: string, bounds: EmbeddedMpvBounds): void;
    /** True when `setBounds` honours `controlsInset`. */
    readonly controlsOverlay?: boolean;
    setPaused(sessionId: string, paused: boolean): void;
    /**
     * Whether anything displays the session's view. Hidden sessions keep
     * playing but draw nothing. Optional: only the macOS addon renders through
     * a display link, and older binaries lack it.
     */
    setRenderVisible?(sessionId: string, visible: boolean): void;
    seek(sessionId: string, seconds: number): void;
    /**
     * Relative seek executed by mpv (`seek <delta> relative+exact`). Optional
     * so an addon binary built before it existed keeps working through the
     * absolute fallback in `EmbeddedMpvNativeService.seekBy`.
     */
    seekBy?(sessionId: string, deltaSeconds: number): void;
    setVolume(sessionId: string, volume: number): void | Promise<void>;
    setAudioTrack(sessionId: string, trackId: number): void;
    setSubtitleTrack?(sessionId: string, trackId: number): void;
    addSubtitle?(sessionId: string, filePath: string): void;
    setSubtitleDelay?(sessionId: string, seconds: number): void;
    setSubtitleStyle?(sessionId: string, style: EmbeddedMpvSubtitleStyle): void;
    setSpeed?(sessionId: string, speed: number): void;
    setAspect?(sessionId: string, aspect: string): void;
    setVideoFit?(sessionId: string, mode: string): void;
    setPictureAdjustments?(
        sessionId: string,
        values: PlayerPictureAdjustments
    ): void;
    startRecording?(sessionId: string, targetPath: string): void;
    stopRecording?(sessionId: string): void;
    getSessionSnapshot(
        sessionId: string
    ): NativeEmbeddedMpvSessionSnapshot | null;
    disposeSession(sessionId: string): void;
}

interface EmbeddedMpvRuntimeSession {
    id: string;
    title: string;
    streamUrl: string;
    startedAt: string;
    updatedAt: string;
    lastPayloadKey: string;
    lastStatus: EmbeddedMpvSessionStatus | null;
    reconnect: EmbeddedMpvReconnectState;
    /** Linux native-view only: the `--include` file carrying the options. */
    optionsFile: string | null;
    /** What `startRecording` was last asked for, until an explicit stop. */
    lastRecordingStart: EmbeddedMpvRecordingStartOptions | null;
    /** Whether the previous refresh reported an active recording. */
    lastRecordingActive: boolean;
    /** A recording was running when the outage began. */
    recordingRunningAtLoss: boolean;
    /** The reload replaced the recorded stream; restart the recording once it plays. */
    restartRecordingAfterReconnect: boolean;
    /** The rejected-options warning was logged for this session. */
    rejectedOptionsReported: boolean;
    /**
     * External subtitle file added through `addSubtitle` and still the
     * track that add selected: an explicit track pick or a user-driven load
     * hands selection back to the user and clears it.
     */
    externalSubtitlePath: string | null;
    /** The automatic reload dropped the external subtitle; re-add it once the reload plays. */
    restoreSubtitleAfterReconnect: boolean;
    /** Explicit Linux native-view track choice, including -1 for Off. */
    linuxSubtitleTrackId?: number;
}

const SUPPORTED_EMBEDDED_MPV_PLATFORMS = new Set<NodeJS.Platform>([
    'darwin',
    'win32',
    'linux',
]);

export class EmbeddedMpvNativeService {
    private addon: NativeEmbeddedMpvAddon | null = null;
    private addonLoadError: Error | null = null;
    private readonly sessions = new Map<string, EmbeddedMpvRuntimeSession>();
    private pollingTimer: NodeJS.Timeout | null = null;
    private readonly pollFailuresLogged = new Set<string>();
    private powerBlockerId: number | null = null;
    private readonly loadAddonModule = createRequire(__filename);
    private cachedLinuxMpvExecutableReason: string | null | undefined;
    /**
     * True while `mpv --version` runs, or was cached, on the inherited PATH
     * because the login shell had not answered: a missing mpv is then no
     * verdict yet.
     */
    private linuxMpvExecutableProbeIsProvisional = false;
    private frameCopyAdapter: EmbeddedMpvFrameCopyAdapter | null = null;
    private sessionOptionsDirectory: string | null = null;
    /**
     * Reloads a dropped stream (see embedded-mpv-reconnect.ts). `publish`
     * runs from a timer, outside the polling try/catch, so it must swallow
     * addon failures itself instead of surfacing an uncaughtException.
     */
    private readonly reconnect = new EmbeddedMpvReconnectCoordinator({
        reload: (sessionId, playback) => {
            const session = this.sessions.get(sessionId);
            if (!session) {
                return;
            }
            const addon = this.getAddon();
            if (session.recordingRunningAtLoss && session.lastRecordingStart) {
                // This reload replaces the recorded stream: the file mpv was
                // writing is over (file it as interrupted, not completed),
                // and the recording is started again once the reload plays.
                // A stream that recovers by itself before this fires keeps
                // its recording running and never reaches this branch.
                embeddedMpvRecordingTracker.onRecordingInterrupted(sessionId);
                session.restartRecordingAfterReconnect = true;
                // Consumed: a failed attempt's next reload must not re-arm
                // the tracker's flush window and postpone the verdict.
                session.recordingRunningAtLoss = false;
            }
            if (session.externalSubtitlePath) {
                // The engines drop external subtitle tracks with the file
                // they were added to (START_FILE clears them); re-add the
                // user's file once the reload plays.
                session.restoreSubtitleAfterReconnect = true;
            }
            addon.loadPlayback(
                sessionId,
                embeddedMpvHlsRedirectMemory.forReload(sessionId, playback),
                ...(session.linuxSubtitleTrackId !== undefined
                    ? [session.linuxSubtitleTrackId]
                    : [])
            );
            // Sessions run with keep-open=yes, so EOF on a live stream leaves
            // mpv paused at the end of the old file and a plain loadfile
            // inherits that pause: the reload then buffers, reports
            // `paused` and never plays. Unpausing is part of the reload.
            try {
                addon.setPaused(sessionId, false);
            } catch (error) {
                logger.warn(
                    `[reconnect] session ${sessionId}: could not clear the keep-open pause after the reload:`,
                    error
                );
            }
        },
        publish: (sessionId) => {
            try {
                this.refreshSession(sessionId);
            } catch (error) {
                logger.error(
                    `[reconnect] Refreshing session "${sessionId}" failed:`,
                    error
                );
            }
        },
    });

    /**
     * Frame-copy engine: helper process + shm ring + renderer canvas.
     * macOS Apple Silicon (owner decision 2026-07-10), Linux x64 and
     * Windows; Intel Macs only with the env var set by hand. main.ts
     * requests it by default through
     * IPTVNATOR_ENABLE_EMBEDDED_MPV_FRAME_COPY=1 unless the user chose the
     * native-view compatibility mode.
     */
    private isFrameCopyEngineRequested(): boolean {
        return ['1', 'true', 'yes', 'on'].includes(
            (process.env[EMBEDDED_MPV_FRAME_COPY_ENV] ?? '')
                .trim()
                .toLowerCase()
        );
    }

    private isFrameCopyEngineActive(): boolean {
        // Requires the helper binary too: a stale request (cleaned native
        // build, bad install) must fall back to the native engine instead
        // of leaving embedded MPV unsupported with no way to recover.
        return this.isFrameCopyEngineRequested() && isFrameCopyRuntimeUsable();
    }

    getActiveEngine(): EmbeddedMpvEngine {
        return this.isFrameCopyEngineActive() ? 'frame-copy' : 'native';
    }

    isFrameCopyAvailable(): boolean {
        return isFrameCopyRuntimeUsable();
    }

    private getFrameCopySupportDetails(): Pick<
        EmbeddedMpvSupport,
        'frameCopyAvailable' | 'frameCopyUnavailableReason'
    > {
        const availability = getFrameCopyRuntimeAvailability();
        if (!('reason' in availability)) {
            return { frameCopyAvailable: true };
        }
        return {
            frameCopyAvailable: false,
            frameCopyUnavailableReason: availability.reason,
        };
    }

    private resolveFrameCopyRuntimeMode(): EmbeddedMpvFrameCopyRuntimeMode | null {
        if (process.platform !== 'linux') {
            return null;
        }
        const availability = getFrameCopyRuntimeAvailability();
        return availability.usable && 'runtimeMode' in availability
            ? availability.runtimeMode
            : null;
    }

    getFrameSource(sessionId: string): EmbeddedMpvFrameSource | null {
        return this.frameCopyAdapter?.getFrameSource(sessionId) ?? null;
    }

    /** Pauses drawing while the window is hidden, for either engine. */
    setFrameVisible(sessionId: string, visible: boolean): void {
        // A report may trail the session it describes; that is not an error.
        if (!this.sessions.has(sessionId)) return;
        // The active engine, not the native-addon cache: frame-copy is never
        // stored in `this.addon`.
        const addon = this.getAddon();
        if (this.frameCopyAdapter !== null && addon === this.frameCopyAdapter) {
            this.frameCopyAdapter.setFrameVisible(sessionId, visible);
            return;
        }
        addon.setRenderVisible?.(sessionId, visible);
    }

    private getFrameCopyAdapter(): EmbeddedMpvFrameCopyAdapter {
        if (!this.frameCopyAdapter) {
            this.frameCopyAdapter = new EmbeddedMpvFrameCopyAdapter({
                resolveHelperPath: resolveFrameCopyHelperPath,
                resolveRuntimeMode: () => this.resolveFrameCopyRuntimeMode(),
                getScaleFactor: () => this.getMainWindowScaleFactor(),
                onFrameSourceChanged: (sessionId, source) => {
                    if (!App.mainWindow || App.mainWindow.isDestroyed()) {
                        return;
                    }
                    App.mainWindow.webContents.send(
                        EMBEDDED_MPV_FRAME_SOURCE_CHANGED,
                        { sessionId, source }
                    );
                },
            });
        }
        return this.frameCopyAdapter;
    }

    private getMainWindowScaleFactor(): number {
        try {
            if (!App.mainWindow || App.mainWindow.isDestroyed()) {
                return 1;
            }
            return screen.getDisplayMatching(App.mainWindow.getBounds())
                .scaleFactor;
        } catch {
            return 1;
        }
    }

    private getMainWindowZoomFactor(): number {
        try {
            if (!App.mainWindow || App.mainWindow.isDestroyed()) {
                return 1;
            }
            return App.mainWindow.webContents.getZoomFactor();
        } catch {
            return 1;
        }
    }

    /**
     * Renderer bounds arrive in CSS pixels; the native-view engines position
     * OS windows in physical pixels (win32/linux) or points (macOS), so at
     * page zoom or display scale ≠ 100% the raw values land the video toward
     * the window's top-left corner at a fraction of its size (#1145). The
     * frame-copy engine must bypass this: it paints into a DOM canvas laid
     * out in CSS pixels, and its adapter already applies the display scale
     * to the render size itself.
     */
    private scaleBoundsForNativeView(
        bounds: EmbeddedMpvBounds
    ): EmbeddedMpvBounds {
        return toNativeViewBounds(bounds, {
            platform: process.platform,
            zoomFactor: this.getMainWindowZoomFactor(),
            displayScaleFactor: this.getMainWindowScaleFactor(),
        });
    }

    private detectCapabilities(): EmbeddedMpvCapabilities {
        if (this.isFrameCopyEngineActive()) {
            return {
                subtitles: true,
                playbackSpeed: true,
                aspectOverride: true,
                videoFit: true,
                screenshot: false,
                recording: true,
                externalSubtitles: true,
                subtitleDelay: true,
                subtitleStyle: true,
                subtitlePosition: true,
                pictureAdjust: true,
            };
        }
        const addon = this.addon;
        return {
            subtitles: typeof addon?.setSubtitleTrack === 'function',
            playbackSpeed: typeof addon?.setSpeed === 'function',
            aspectOverride: typeof addon?.setAspect === 'function',
            videoFit: typeof addon?.setVideoFit === 'function',
            screenshot: false,
            recording:
                typeof addon?.startRecording === 'function' &&
                typeof addon?.stopRecording === 'function',
            externalSubtitles: typeof addon?.addSubtitle === 'function',
            subtitleDelay: typeof addon?.setSubtitleDelay === 'function',
            subtitleStyle: typeof addon?.setSubtitleStyle === 'function',
            subtitlePosition: typeof addon?.setSubtitleStyle === 'function',
            pictureAdjust: typeof addon?.setPictureAdjustments === 'function',
            controlsOverlay: addon?.controlsOverlay === true,
        };
    }

    /**
     * Whether `getSupport()` would now run the uncached Linux bare-name
     * `mpv --version` probe, i.e. reach the native-engine checks: no
     * frame-copy engine, a usable display server and the feature enabled.
     * The IPC layer waits for the login shell PATH only then.
     */
    willProbeLinuxMpvExecutable(): boolean {
        return (
            process.platform === 'linux' &&
            this.cachedLinuxMpvExecutableReason === undefined &&
            !this.isUnsupportedLinuxDisplayServer() &&
            isEmbeddedMpvFeatureEnabled() &&
            !this.isFrameCopyEngineActive()
        );
    }

    /**
     * Drops the cached `mpv --version` result, found or missing, so the next
     * support check probes again. For a probe that ran before the login
     * shell PATH arrived: that PATH may add mpv or leave out the directory
     * the inherited one found it in.
     */
    forgetLinuxMpvExecutableProbe(): void {
        this.cachedLinuxMpvExecutableReason = undefined;
        this.linuxMpvExecutableProbeIsProvisional = false;
    }

    /**
     * Declares that the probe sees the inherited PATH, the login shell one
     * not having arrived. Until `forgetLinuxMpvExecutableProbe()`, a missing
     * mpv is reported as `inconclusive`, so no caller settles on it.
     */
    markLinuxMpvExecutableProbeProvisional(): void {
        this.linuxMpvExecutableProbeIsProvisional = true;
    }

    getSupport(): EmbeddedMpvSupport {
        if (!SUPPORTED_EMBEDDED_MPV_PLATFORMS.has(process.platform)) {
            return {
                supported: false,
                platform: process.platform,
                reason: 'Embedded MPV is currently available on macOS, Windows, and Linux only.',
            };
        }

        // The frame-copy engine renders offscreen (headless EGL on Linux,
        // WGL on Windows) into a renderer canvas: the Linux X11/Xwayland and
        // system-mpv requirements below only bind the native --wid engine. Both
        // native-engine failure returns still advertise frameCopyAvailable
        // so the Settings toggle stays reachable — otherwise the states the
        // frame-copy engine exists to fix would hide the way to enable it.
        if (
            this.isUnsupportedLinuxDisplayServer() &&
            !this.isFrameCopyEngineActive()
        ) {
            return {
                supported: false,
                platform: process.platform,
                reason: 'Embedded MPV on Linux currently requires X11 or Xwayland. Native Wayland embedding is not supported yet.',
                ...this.getFrameCopySupportDetails(),
            };
        }

        if (!isEmbeddedMpvFeatureEnabled()) {
            return {
                supported: false,
                platform: process.platform,
                reason: `Embedded MPV is an experimental desktop player. Set ${EMBEDDED_MPV_EXPERIMENT_ENV}=1 to enable it for local development builds, or use a packaged build with the bundled runtime.`,
            };
        }

        // A requested-but-unavailable frame-copy engine (wrong platform or
        // missing helper) intentionally falls through to the native path so
        // embedded MPV keeps working on the native engine.
        if (this.isFrameCopyEngineActive()) {
            return {
                supported: true,
                platform: process.platform,
                engine: 'frame-copy',
                ...this.getFrameCopySupportDetails(),
                capabilities: this.detectCapabilities(),
            };
        }

        const missingLinuxMpvExecutableReason =
            this.getMissingLinuxMpvExecutableReason();
        if (missingLinuxMpvExecutableReason) {
            return {
                supported: false,
                platform: process.platform,
                reason: missingLinuxMpvExecutableReason,
                ...(this.linuxMpvExecutableProbeIsProvisional
                    ? { inconclusive: true }
                    : {}),
                ...this.getFrameCopySupportDetails(),
            };
        }

        if (this.addon) {
            try {
                if (!this.addon.isSupported()) {
                    return {
                        supported: false,
                        platform: process.platform,
                        reason: 'The native embedded MPV addon reported itself as unsupported.',
                    };
                }

                return {
                    supported: true,
                    platform: process.platform,
                    engine: this.getActiveEngine(),
                    ...this.getFrameCopySupportDetails(),
                    capabilities: this.detectCapabilities(),
                };
            } catch (error) {
                return {
                    supported: false,
                    platform: process.platform,
                    reason:
                        error instanceof Error ? error.message : String(error),
                };
            }
        }

        if (this.addonLoadError) {
            return {
                supported: false,
                platform: process.platform,
                reason: this.addonLoadError.message,
            };
        }

        const candidatePaths = this.getAddonCandidatePaths();
        const existingCandidatePath = candidatePaths.find((candidatePath) =>
            existsSync(candidatePath)
        );

        if (!existingCandidatePath) {
            return {
                supported: false,
                platform: process.platform,
                reason:
                    this.readUnavailableReason(candidatePaths) ??
                    [
                        'Unable to locate the embedded MPV native addon.',
                        ...candidatePaths.map(
                            (candidatePath) => `- ${candidatePath}`
                        ),
                    ].join('\n'),
            };
        }

        const missingRuntimeReason = this.getMissingRuntimeReason(
            existingCandidatePath
        );
        if (missingRuntimeReason) {
            return {
                supported: false,
                platform: process.platform,
                reason: missingRuntimeReason,
            };
        }

        try {
            const addon = this.getAddon();
            if (!addon.isSupported()) {
                return {
                    supported: false,
                    platform: process.platform,
                    reason: 'The native embedded MPV addon reported itself as unsupported.',
                };
            }

            return {
                supported: true,
                platform: process.platform,
                engine: this.getActiveEngine(),
                ...this.getFrameCopySupportDetails(),
                capabilities: this.detectCapabilities(),
            };
        } catch (error) {
            return {
                supported: false,
                platform: process.platform,
                reason: error instanceof Error ? error.message : String(error),
            };
        }
    }

    prepareAddon(): EmbeddedMpvSupport {
        const support = this.getSupport();
        if (!support.supported) {
            return support;
        }

        try {
            const addon = this.getAddon();
            if (!addon.isSupported()) {
                return {
                    supported: false,
                    platform: process.platform,
                    reason: 'The native embedded MPV addon reported itself as unsupported.',
                };
            }

            return {
                supported: true,
                platform: process.platform,
                engine: this.getActiveEngine(),
                ...this.getFrameCopySupportDetails(),
                capabilities: this.detectCapabilities(),
            };
        } catch (error) {
            return {
                supported: false,
                platform: process.platform,
                reason: error instanceof Error ? error.message : String(error),
            };
        }
    }

    createSession(
        bounds: EmbeddedMpvBounds,
        title = '',
        initialVolume = 1,
        options?: EmbeddedMpvSessionOptions
    ): EmbeddedMpvSession {
        this.assertEmbeddedMpvEnabled();
        const addon = this.getAddon();
        // The frame-copy adapter ignores the native window handle (frames go
        // through shm to a DOM canvas), so skip resolving it — under native
        // Wayland the handle assertion would reject an engine that does not
        // embed into the window at all. Derive the skip from the dispatched
        // addon rather than re-evaluating the engine gate, so the two
        // decisions cannot disagree.
        const usesFrameCopyAddon =
            this.frameCopyAdapter !== null && addon === this.frameCopyAdapter;
        const windowHandle = usesFrameCopyAddon
            ? Buffer.alloc(0)
            : this.getMainWindowHandle();
        const startedAt = new Date().toISOString();
        const { addonOptions, optionsFile } = this.prepareSessionOptions(
            options?.extraOptions ?? [],
            usesFrameCopyAddon
        );
        let sessionId: string;
        try {
            sessionId = addon.createSession(
                windowHandle,
                usesFrameCopyAddon
                    ? bounds
                    : this.scaleBoundsForNativeView(bounds),
                title,
                initialVolume,
                addonOptions,
                // Frame-copy only; the native addon keeps its signature.
                ...(usesFrameCopyAddon
                    ? [options?.renderAtVideoSize === true]
                    : [])
            );
        } catch (error) {
            removeSessionOptionsFile(optionsFile);
            throw error;
        }

        this.sessions.set(sessionId, {
            id: sessionId,
            title,
            streamUrl: '',
            startedAt,
            updatedAt: startedAt,
            lastPayloadKey: '',
            lastStatus: null,
            reconnect: createEmbeddedMpvReconnectState(
                options?.autoReconnect ?? true
            ),
            optionsFile,
            lastRecordingStart: null,
            lastRecordingActive: false,
            recordingRunningAtLoss: false,
            restartRecordingAfterReconnect: false,
            rejectedOptionsReported: false,
            externalSubtitlePath: null,
            restoreSubtitleAfterReconnect: false,
        });

        this.ensurePolling();
        this.ensureRendererLifecycleWatch();
        return (
            this.refreshSession(sessionId) ?? {
                id: sessionId,
                title,
                streamUrl: '',
                status: 'idle',
                positionSeconds: 0,
                durationSeconds: null,
                volume: 1,
                audioTracks: [],
                selectedAudioTrackId: null,
                subtitleTracks: [],
                selectedSubtitleTrackId: null,
                playbackSpeed: 1,
                aspectOverride: 'no',
                recording: { active: false },
                startedAt,
                updatedAt: startedAt,
            }
        );
    }

    /**
     * `sourcePlayback` is what the user picked when `playback` carries a
     * resolved HLS redirect target (#1688); reconnects reload the source.
     */
    loadPlayback(
        sessionId: string,
        playback: ResolvedPortalPlayback,
        sourcePlayback: ResolvedPortalPlayback = playback
    ): void {
        this.assertEmbeddedMpvEnabled();
        const addon = this.getAddon();
        const session = this.getRuntimeSession(sessionId);
        session.title = playback.title ?? session.title;
        session.streamUrl = playback.streamUrl ?? session.streamUrl;
        session.updatedAt = new Date().toISOString();
        this.reconnect.onUserLoad(session.reconnect, sourcePlayback);
        embeddedMpvHlsRedirectMemory.remember(
            sessionId,
            sourcePlayback.streamUrl,
            playback.streamUrl
        );
        // A user-driven replacement stops an active recording by design
        // (see "Live Stream Recording"); only an automatic reload restarts it.
        session.lastRecordingStart = null;
        session.recordingRunningAtLoss = false;
        session.restartRecordingAfterReconnect = false;
        // A user-driven load drops the old file and any stream-specific ID.
        session.linuxSubtitleTrackId = undefined;
        session.externalSubtitlePath = null;
        session.restoreSubtitleAfterReconnect = false;
        addon.loadPlayback(sessionId, playback);
        this.refreshSession(sessionId);
    }

    setBounds(sessionId: string, bounds: EmbeddedMpvBounds): void {
        this.assertEmbeddedMpvEnabled();
        const addon = this.getAddon();
        const usesFrameCopyAddon =
            this.frameCopyAdapter !== null && addon === this.frameCopyAdapter;
        addon.setBounds(
            sessionId,
            usesFrameCopyAddon ? bounds : this.scaleBoundsForNativeView(bounds)
        );
    }

    setPaused(sessionId: string, paused: boolean): EmbeddedMpvSession | null {
        this.assertEmbeddedMpvEnabled();
        if (paused) {
            // A pause sent while the session sits in a loss state never
            // surfaces as a `paused` status, so the command itself has to
            // call off a scheduled reload (see embedded-mpv-reconnect.ts).
            const session = this.sessions.get(sessionId);
            if (session) {
                this.reconnect.onUserPause(session.reconnect);
            }
        }
        this.getAddon().setPaused(sessionId, paused);
        return this.refreshSession(sessionId);
    }

    seek(sessionId: string, seconds: number): EmbeddedMpvSession | null {
        this.assertEmbeddedMpvEnabled();
        this.onUserSeek(sessionId);
        this.getAddon().seek(sessionId, seconds);
        return this.refreshSession(sessionId);
    }

    /**
     * Seeks relative to mpv's own playback position. The renderer must not
     * derive an absolute target from its `positionSeconds`: that value is a
     * whole-second snapshot refreshed at most every 500 ms and a seek reply
     * does not carry the new position yet, so rapid arrow presses computed
     * from it all land on the same target. mpv merges queued relative seeks,
     * so presses accumulate the way they do in mpv itself. An addon without
     * `seekBy` falls back to an absolute seek from its own, fresher snapshot.
     */
    seekBy(sessionId: string, deltaSeconds: number): EmbeddedMpvSession | null {
        this.assertEmbeddedMpvEnabled();
        const addon = this.getAddon();
        if (!Number.isFinite(deltaSeconds)) {
            return this.refreshSession(sessionId);
        }
        this.onUserSeek(sessionId);
        if (typeof addon.seekBy === 'function') {
            addon.seekBy(sessionId, deltaSeconds);
        } else {
            const position =
                addon.getSessionSnapshot(sessionId)?.positionSeconds ?? 0;
            addon.seek(sessionId, Math.max(0, position + deltaSeconds));
        }
        return this.refreshSession(sessionId);
    }

    /** A seek invalidates the reconnect's resume point (embedded-mpv-reconnect.ts). */
    private onUserSeek(sessionId: string): void {
        const session = this.sessions.get(sessionId);
        if (session) {
            this.reconnect.onUserSeek(session.reconnect);
        }
    }

    async setVolume(
        sessionId: string,
        volume: number
    ): Promise<EmbeddedMpvSession | null> {
        this.assertEmbeddedMpvEnabled();
        await this.getAddon().setVolume(sessionId, volume);
        return this.refreshSession(sessionId);
    }

    setAudioTrack(
        sessionId: string,
        trackId: number
    ): EmbeddedMpvSession | null {
        this.assertEmbeddedMpvEnabled();
        this.getAddon().setAudioTrack(sessionId, trackId);
        return this.refreshSession(sessionId);
    }

    setSubtitleTrack(
        sessionId: string,
        trackId: number
    ): EmbeddedMpvSession | null {
        this.assertEmbeddedMpvEnabled();
        const addon = this.getAddon();
        if (typeof addon.setSubtitleTrack !== 'function') {
            throw new Error(
                'Embedded MPV addon does not support subtitle tracks. Rebuild the native addon to enable this feature.'
            );
        }
        addon.setSubtitleTrack(sessionId, trackId);
        // An explicit pick after an external file was added hands the
        // selection back to the user: nothing is re-selected for them later.
        const session = this.sessions.get(sessionId);
        if (session) {
            if (
                process.platform === 'linux' &&
                addon !== this.frameCopyAdapter
            ) {
                session.linuxSubtitleTrackId = trackId;
            }
            session.externalSubtitlePath = null;
            session.restoreSubtitleAfterReconnect = false;
        }
        return this.refreshSession(sessionId);
    }

    addSubtitle(
        sessionId: string,
        filePath: string
    ): EmbeddedMpvSession | null {
        this.assertEmbeddedMpvEnabled();
        const addon = this.getAddon();
        if (typeof addon.addSubtitle !== 'function') {
            throw new Error(
                'Embedded MPV addon does not support external subtitles. Rebuild the native addon to enable this feature.'
            );
        }
        const normalized = typeof filePath === 'string' ? filePath.trim() : '';
        if (!normalized || !existsSync(normalized)) {
            throw new Error('The selected subtitle file was not found.');
        }
        addon.addSubtitle(sessionId, normalized);
        const session = this.sessions.get(sessionId);
        if (session) {
            session.externalSubtitlePath = normalized;
        }
        return this.refreshSession(sessionId);
    }

    setSubtitleDelay(
        sessionId: string,
        seconds: number
    ): EmbeddedMpvSession | null {
        this.assertEmbeddedMpvEnabled();
        const addon = this.getAddon();
        if (typeof addon.setSubtitleDelay !== 'function') {
            throw new Error(
                'Embedded MPV addon does not support subtitle delay. Rebuild the native addon to enable this feature.'
            );
        }
        // Same rules as the renderer, same implementation: the shared helper
        // is the one place the limits are defined.
        addon.setSubtitleDelay(sessionId, clampSubtitleDelay(seconds));
        return this.refreshSession(sessionId);
    }

    setSubtitleStyle(
        sessionId: string,
        style: EmbeddedMpvSubtitleStyle
    ): EmbeddedMpvSession | null {
        this.assertEmbeddedMpvEnabled();
        const addon = this.getAddon();
        if (typeof addon.setSubtitleStyle !== 'function') {
            throw new Error(
                'Embedded MPV addon does not support subtitle styling. Rebuild the native addon to enable this feature.'
            );
        }
        // Re-validate untrusted IPC input with the exact renderer rules.
        addon.setSubtitleStyle(sessionId, normalizeSubtitleStyle(style));
        return this.refreshSession(sessionId);
    }

    setPictureAdjustments(
        sessionId: string,
        values: unknown
    ): EmbeddedMpvSession | null {
        this.assertEmbeddedMpvEnabled();
        const addon = this.getAddon();
        if (typeof addon.setPictureAdjustments !== 'function') {
            throw new Error(
                'Embedded MPV addon does not support picture adjustments. Rebuild the native addon to enable this feature.'
            );
        }
        // Re-validate untrusted IPC input with the exact renderer rules.
        addon.setPictureAdjustments(
            sessionId,
            normalizePictureAdjustments(values)
        );
        return this.refreshSession(sessionId);
    }

    async selectSubtitleFile(): Promise<string | null> {
        const result = await dialog.showOpenDialog({
            properties: ['openFile'],
            title: 'Select Subtitle File',
            filters: [
                {
                    name: 'Subtitle files',
                    extensions: ['srt', 'ass', 'ssa', 'vtt', 'sub'],
                },
            ],
        });

        if (result.canceled || result.filePaths.length === 0) {
            return null;
        }

        return result.filePaths[0];
    }

    setSpeed(sessionId: string, speed: number): EmbeddedMpvSession | null {
        this.assertEmbeddedMpvEnabled();
        const addon = this.getAddon();
        if (typeof addon.setSpeed !== 'function') {
            throw new Error(
                'Embedded MPV addon does not support playback speed. Rebuild the native addon to enable this feature.'
            );
        }
        addon.setSpeed(sessionId, speed);
        return this.refreshSession(sessionId);
    }

    setVideoFit(
        sessionId: string,
        mode: 'original' | 'crop' | 'stretch'
    ): EmbeddedMpvSession | null {
        this.assertEmbeddedMpvEnabled();
        if (!['original', 'crop', 'stretch'].includes(mode)) {
            throw new Error('Invalid video fit mode.');
        }
        const addon = this.getAddon();
        if (typeof addon.setVideoFit !== 'function') {
            throw new Error(
                'Embedded MPV addon does not support video fit. Rebuild the native addon.'
            );
        }
        addon.setVideoFit(sessionId, mode);
        return this.refreshSession(sessionId);
    }

    setAspect(sessionId: string, aspect: string): EmbeddedMpvSession | null {
        this.assertEmbeddedMpvEnabled();
        const addon = this.getAddon();
        if (typeof addon.setAspect !== 'function') {
            throw new Error(
                'Embedded MPV addon does not support aspect override. Rebuild the native addon to enable this feature.'
            );
        }
        addon.setAspect(sessionId, aspect);
        return this.refreshSession(sessionId);
    }

    startRecording(
        sessionId: string,
        options: EmbeddedMpvRecordingStartOptions = {}
    ): EmbeddedMpvSession | null {
        this.assertEmbeddedMpvEnabled();
        const addon = this.getAddon();
        if (
            typeof addon.startRecording !== 'function' ||
            typeof addon.stopRecording !== 'function'
        ) {
            throw new Error(
                'Embedded MPV addon does not support stream recording. Rebuild the native addon to enable this feature.'
            );
        }

        const session = this.getRuntimeSession(sessionId);
        const directory =
            options.directory?.trim() || this.getDefaultRecordingFolder();
        mkdirSync(directory, { recursive: true });

        const fallbackChannelName =
            options.title || session.title || 'IPTVnator recording';
        const targetPath = this.reserveRecordingTargetPath(
            directory,
            fallbackChannelName
        );
        try {
            addon.startRecording(sessionId, targetPath);
        } catch (error) {
            this.releaseReservedRecordingTargetPath(targetPath);
            throw error;
        }
        // Register with the tracker before the refresh below broadcasts the
        // first snapshot, so an immediately-active recording (frame-copy) is
        // observed as such.
        embeddedMpvRecordingTracker.onRecordingStarted({
            sessionId,
            targetPath,
            fallbackChannelName,
            metadata: options.metadata,
        });
        session.lastRecordingStart = { ...options };
        return this.refreshSession(sessionId);
    }

    stopRecording(sessionId: string): EmbeddedMpvSession | null {
        this.assertEmbeddedMpvEnabled();
        const addon = this.getAddon();
        if (typeof addon.stopRecording !== 'function') {
            throw new Error(
                'Embedded MPV addon does not support stream recording. Rebuild the native addon to enable this feature.'
            );
        }
        addon.stopRecording(sessionId);
        embeddedMpvRecordingTracker.onRecordingStopped(sessionId);
        const session = this.sessions.get(sessionId);
        if (session) {
            session.lastRecordingStart = null;
            session.recordingRunningAtLoss = false;
            session.restartRecordingAfterReconnect = false;
        }
        return this.refreshSession(sessionId);
    }

    /**
     * An automatic reload replaces the stream, which stops mpv's
     * `stream-record` and lets the tracker finalize that file as an
     * interrupted partial. Once the reload plays, the recording the user had
     * running is started again into a fresh file with the same folder,
     * title and metadata, so a transient outage costs seconds, not the rest
     * of the programme. Deferred out of `refreshSession`, which must not
     * re-enter itself.
     */
    private restartRecordingAfterReconnect(sessionId: string): void {
        const session = this.sessions.get(sessionId);
        if (!session?.lastRecordingStart) {
            return;
        }
        try {
            this.startRecording(sessionId, session.lastRecordingStart);
        } catch (error) {
            logger.warn(
                `[reconnect] session ${sessionId}: could not restart the recording after the reload:`,
                error
            );
        }
    }

    getDefaultRecordingFolder(): string {
        return app.getPath('downloads');
    }

    async selectRecordingFolder(): Promise<string | null> {
        const result = await dialog.showOpenDialog({
            properties: ['openDirectory', 'createDirectory'],
            title: 'Select Recording Folder',
            defaultPath: this.getDefaultRecordingFolder(),
        });

        if (result.canceled || result.filePaths.length === 0) {
            return null;
        }

        return result.filePaths[0];
    }

    /**
     * How the session options reach the engine. In-process engines take the
     * list directly; the frame-copy adapter sends it over the helper's
     * stdin; Linux native-view runs a separate `mpv --wid` process whose
     * argv is world-readable, so there the list goes into a user-only
     * config file referenced with `--include`.
     */
    private prepareSessionOptions(
        extraOptions: string[],
        usesFrameCopyAddon: boolean
    ): { addonOptions: string[]; optionsFile: string | null } {
        if (
            process.platform !== 'linux' ||
            usesFrameCopyAddon ||
            extraOptions.length === 0
        ) {
            return { addonOptions: extraOptions, optionsFile: null };
        }
        if (this.sessionOptionsDirectory === null) {
            const root = resolveSessionOptionsRoot(app.getPath('userData'));
            sweepSessionOptionsFiles(root);
            this.sessionOptionsDirectory = resolveSessionOptionsDirectory(root);
        }
        const optionsFile = writeSessionOptionsFile(
            this.sessionOptionsDirectory,
            extraOptions
        );
        return { addonOptions: [`include=${optionsFile}`], optionsFile };
    }

    disposeSession(sessionId: string): EmbeddedMpvSession | null {
        const session = this.sessions.get(sessionId);
        if (!session) {
            return null;
        }
        this.reconnect.cancel(session.reconnect);
        embeddedMpvHlsRedirectMemory.forget(sessionId);
        session.lastRecordingStart = null;
        session.recordingRunningAtLoss = false;
        session.restartRecordingAfterReconnect = false;
        session.externalSubtitlePath = null;
        session.restoreSubtitleAfterReconnect = false;
        removeSessionOptionsFile(session.optionsFile);
        session.optionsFile = null;

        let lastRecording: EmbeddedMpvRecordingState | undefined;
        try {
            const addon = this.getAddon();
            try {
                lastRecording = addon.getSessionSnapshot(sessionId)?.recording;
            } catch {
                lastRecording = undefined;
            }
            addon.disposeSession(sessionId);
        } catch {
            // Native dispose failures must not block registry cleanup or the
            // closed-session broadcast below.
        }

        this.sessions.delete(sessionId);
        this.pollFailuresLogged.delete(sessionId);
        const payload: EmbeddedMpvSession = {
            id: session.id,
            title: session.title,
            streamUrl: session.streamUrl,
            status: 'closed',
            positionSeconds: 0,
            durationSeconds: null,
            volume: 1,
            audioTracks: [],
            selectedAudioTrackId: null,
            subtitleTracks: [],
            selectedSubtitleTrackId: null,
            playbackSpeed: 1,
            aspectOverride: 'no',
            recording: this.createClosedRecordingState(lastRecording),
            startedAt: session.startedAt,
            updatedAt: new Date().toISOString(),
        };
        this.sendSessionUpdate(payload);
        this.stopPollingIfIdle();
        this.updatePowerBlocker();
        return payload;
    }

    shutdown(): void {
        const sessionIds = [...this.sessions.keys()];
        sessionIds.forEach((sessionId) => this.disposeSession(sessionId));
        removeSessionOptionsDirectory(this.sessionOptionsDirectory);
        this.sessionOptionsDirectory = null;
        if (this.pollingTimer) {
            clearInterval(this.pollingTimer);
            this.pollingTimer = null;
        }
        this.updatePowerBlocker();
    }

    private ensurePolling(): void {
        if (this.pollingTimer) {
            return;
        }

        this.pollingTimer = setInterval(() => {
            [...this.sessions.keys()].forEach((sessionId) => {
                // An addon-side throw must not escape the interval callback:
                // it would surface as an uncaughtException in the main
                // process every 500 ms while the timer keeps running. Log
                // each session's first failure only — tracked per session so
                // a healthy session in the same tick cannot reset the
                // suppression for a failing one.
                try {
                    this.refreshSession(sessionId);
                    this.pollFailuresLogged.delete(sessionId);
                } catch (error) {
                    if (!this.pollFailuresLogged.has(sessionId)) {
                        this.pollFailuresLogged.add(sessionId);
                        logger.error(
                            `Polling session "${sessionId}" failed:`,
                            error
                        );
                    }
                }
            });
        }, 500);
    }

    /**
     * Sessions are torn down by the renderer's Angular lifecycle, which
     * never runs when the renderer crashes or hard-reloads (dev-server HMR,
     * Cmd+R) or when the window is closed. On macOS closing the last window
     * keeps the app alive, so `will-quit` cleanup never runs either. Without
     * this watch, native mpv handles or frame-copy helper processes keep
     * playing (or leak) until app shutdown.
     *
     * The watch follows the current main-window WebContents: the Dock
     * `activate` path recreates the window, and the new WebContents needs its
     * own listeners.
     */
    private watchedWebContents: WebContents | null = null;

    private ensureRendererLifecycleWatch(): void {
        if (!App.mainWindow || App.mainWindow.isDestroyed()) {
            return;
        }
        const webContents = App.mainWindow.webContents;
        if (this.watchedWebContents === webContents) {
            return;
        }
        this.watchedWebContents = webContents;

        const disposeAll = (reason: string) => {
            if (this.sessions.size === 0) {
                return;
            }
            logger.warn(
                `Disposing ${this.sessions.size} session(s): renderer ${reason}`
            );
            [...this.sessions.keys()].forEach((sessionId) => {
                try {
                    this.disposeSession(sessionId);
                } catch {
                    // best-effort reaping; polling cleanup handles the rest
                }
            });
        };

        webContents.on('render-process-gone', (_event, details) =>
            disposeAll(`process gone (${details.reason})`)
        );
        // Full navigations/reloads only — in-app Angular routing emits
        // did-navigate-in-page and must not kill the active session.
        webContents.on('did-navigate', () => disposeAll('reloaded'));
        webContents.on('destroyed', () => {
            disposeAll('closed');
            if (this.watchedWebContents === webContents) {
                this.watchedWebContents = null;
            }
        });
    }

    private stopPollingIfIdle(): void {
        if (this.sessions.size > 0 || !this.pollingTimer) {
            return;
        }

        clearInterval(this.pollingTimer);
        this.pollingTimer = null;
    }

    /**
     * Re-adds the external subtitle file an automatic reload dropped. The
     * helper's `sub-add` selects the added track, which restores what the
     * user saw before the drop; `sub-delay` is an mpv-global property and
     * survives the reload on its own.
     */
    private restoreSubtitleAfterReconnect(sessionId: string): void {
        const session = this.sessions.get(sessionId);
        const filePath = session?.externalSubtitlePath;
        if (!session || !filePath) {
            return;
        }
        try {
            const addon = this.getAddon();
            if (typeof addon.addSubtitle !== 'function') {
                return;
            }
            if (!existsSync(filePath)) {
                session.externalSubtitlePath = null;
                logger.warn(
                    `[reconnect] session ${sessionId}: the external subtitle file is gone; not restoring it after the reload`
                );
                return;
            }
            addon.addSubtitle(sessionId, filePath);
        } catch (error) {
            logger.warn(
                `[reconnect] session ${sessionId}: could not restore the external subtitle after the reload:`,
                error
            );
        }
    }

    /**
     * A syntactically valid option libmpv still refused (unknown name, bad
     * value) is otherwise invisible outside a trace run; log the key once so
     * the user learns the line did not apply. Keys only — a value may carry
     * credentials (`http-header-fields`, proxies).
     */
    private reportRejectedOptions(
        session: EmbeddedMpvRuntimeSession,
        snapshot: NativeEmbeddedMpvSessionSnapshot
    ): void {
        if (
            session.rejectedOptionsReported ||
            !Array.isArray(snapshot.rejectedOptionKeys) ||
            snapshot.rejectedOptionKeys.length === 0
        ) {
            return;
        }
        session.rejectedOptionsReported = true;
        logger.warn(
            `session ${session.id}: libmpv rejected extra option(s) ${snapshot.rejectedOptionKeys.join(', ')} (Settings > Playback > Embedded MPV)`
        );
    }

    private refreshSession(sessionId: string): EmbeddedMpvSession | null {
        const addon = this.getAddon();
        const session = this.sessions.get(sessionId);
        if (!session) {
            return null;
        }

        const snapshot = addon.getSessionSnapshot(sessionId);
        if (!snapshot) {
            return null;
        }
        this.reportRejectedOptions(session, snapshot);

        const payload: EmbeddedMpvSession = {
            id: session.id,
            title: session.title,
            streamUrl: snapshot.streamUrl || session.streamUrl,
            status: snapshot.status,
            positionSeconds: Math.max(0, Math.floor(snapshot.positionSeconds)),
            durationSeconds:
                typeof snapshot.durationSeconds === 'number'
                    ? Math.max(0, Math.floor(snapshot.durationSeconds))
                    : null,
            volume: typeof snapshot.volume === 'number' ? snapshot.volume : 1,
            audioTracks: Array.isArray(snapshot.audioTracks)
                ? snapshot.audioTracks
                : [],
            selectedAudioTrackId:
                typeof snapshot.selectedAudioTrackId === 'number'
                    ? snapshot.selectedAudioTrackId
                    : null,
            subtitleTracks: Array.isArray(snapshot.subtitleTracks)
                ? snapshot.subtitleTracks
                : [],
            selectedSubtitleTrackId:
                typeof snapshot.selectedSubtitleTrackId === 'number'
                    ? snapshot.selectedSubtitleTrackId
                    : null,
            chapters: normalizeEmbeddedMpvChapters(snapshot.chapters),
            playbackSpeed:
                typeof snapshot.playbackSpeed === 'number'
                    ? snapshot.playbackSpeed
                    : 1,
            aspectOverride:
                typeof snapshot.aspectOverride === 'string'
                    ? snapshot.aspectOverride
                    : 'no',
            ...(typeof snapshot.videoWidth === 'number' &&
            typeof snapshot.videoHeight === 'number'
                ? {
                      videoWidth: snapshot.videoWidth,
                      videoHeight: snapshot.videoHeight,
                  }
                : {}),
            ...(snapshot.stats && Object.keys(snapshot.stats).length > 0
                ? { stats: snapshot.stats }
                : {}),
            recording: snapshot.recording ?? { active: false },
            startedAt: session.startedAt,
            updatedAt: new Date().toISOString(),
            ...(snapshot.error ? { error: snapshot.error } : {}),
        };

        const previousStatus = session.lastStatus;
        session.streamUrl = payload.streamUrl;
        session.updatedAt = payload.updatedAt;
        session.lastStatus = payload.status;
        if (
            previousStatus !== payload.status &&
            isExternalPlayerTraceEnabled()
        ) {
            // Status transitions are the whole input of the reconnect policy;
            // tracing them (never the URL) is what makes a "why did it not
            // reconnect" report answerable.
            trace(
                'embedded-mpv',
                `session ${sessionId} status ${previousStatus ?? 'none'} -> ${payload.status}`,
                payload.error ? { error: payload.error } : undefined
            );
        }
        const reconnect = this.reconnect.observe(
            sessionId,
            session.reconnect,
            payload.status,
            previousStatus,
            payload.positionSeconds,
            snapshot.errorOrigin,
            payload.durationSeconds
        );
        if (reconnect) {
            payload.reconnect = reconnect;
        }
        if (
            reconnect &&
            session.lastRecordingStart &&
            !session.restartRecordingAfterReconnect &&
            (payload.recording?.active === true ||
                (session.lastRecordingActive &&
                    (previousStatus === 'playing' ||
                        previousStatus === 'paused')))
        ) {
            // The outage began while a recording was running. Whether that
            // recording is over is decided by the reload hook: only an
            // actual reload replaces the stream and stops it. Recording
            // starts asynchronously on Windows native-view and frame-copy,
            // so a recording started shortly before the drop is acknowledged
            // as active only in a later poll of the pending outage — accept
            // it whenever the engine reports it, not just on the transition.
            session.recordingRunningAtLoss = true;
        } else if (
            reconnect === null &&
            payload.status === 'playing' &&
            previousStatus !== 'playing'
        ) {
            // Back to playing: either our reload succeeded (restart the
            // recording it stopped) or the stream recovered on its own
            // (the recording never stopped; nothing to do).
            const restart = session.restartRecordingAfterReconnect;
            session.recordingRunningAtLoss = false;
            session.restartRecordingAfterReconnect = false;
            if (restart) {
                setTimeout(
                    () => this.restartRecordingAfterReconnect(sessionId),
                    0
                );
            }
            const restoreSubtitle = session.restoreSubtitleAfterReconnect;
            session.restoreSubtitleAfterReconnect = false;
            if (restoreSubtitle) {
                setTimeout(
                    () => this.restoreSubtitleAfterReconnect(sessionId),
                    0
                );
            }
        }
        session.lastRecordingActive = payload.recording?.active === true;
        // The refresh timestamp must not participate in the diff key,
        // otherwise every poll tick looks like a change and the renderer
        // receives an IPC update every 500 ms even while paused.
        const nextPayloadKey = JSON.stringify({ ...payload, updatedAt: '' });
        if (session.lastPayloadKey !== nextPayloadKey) {
            session.lastPayloadKey = nextPayloadKey;
            this.sendSessionUpdate(payload);
        }

        this.updatePowerBlocker();
        return payload;
    }

    private hasPlayingSession(): boolean {
        for (const session of this.sessions.values()) {
            if (session.lastStatus === 'playing') {
                return true;
            }
        }
        return false;
    }

    private updatePowerBlocker(): void {
        const shouldBlock = this.hasPlayingSession();

        if (shouldBlock && this.powerBlockerId === null) {
            try {
                this.powerBlockerId = powerSaveBlocker.start(
                    'prevent-display-sleep'
                );
            } catch {
                this.powerBlockerId = null;
            }
            return;
        }

        if (!shouldBlock && this.powerBlockerId !== null) {
            const blockerId = this.powerBlockerId;
            this.powerBlockerId = null;
            try {
                if (powerSaveBlocker.isStarted(blockerId)) {
                    powerSaveBlocker.stop(blockerId);
                }
            } catch {
                // ignore — assertion will be cleaned up when the process exits
            }
        }
    }

    private sendSessionUpdate(session: EmbeddedMpvSession): void {
        // The tracker must see every snapshot — including the synthetic
        // closed/error payloads — even when no window is left to notify:
        // implicit stops (stream replacement, helper crash, dispose) are only
        // observable here.
        embeddedMpvRecordingTracker.observeSnapshot(session);

        // While the window closes, its WebContents is destroyed before the
        // BrowserWindow; sending then throws and would skip the dispose
        // bookkeeping (power blocker, polling) that follows this call.
        const webContents = App.mainWindow?.isDestroyed()
            ? null
            : App.mainWindow?.webContents;
        if (!webContents || webContents.isDestroyed?.()) {
            return;
        }

        webContents.send(EMBEDDED_MPV_SESSION_UPDATE, session);
    }

    private getRuntimeSession(sessionId: string): EmbeddedMpvRuntimeSession {
        const session = this.sessions.get(sessionId);
        if (!session) {
            throw new Error(
                `Embedded MPV session "${sessionId}" was not found.`
            );
        }

        return session;
    }

    private getMainWindowHandle(): Buffer {
        if (!App.mainWindow || App.mainWindow.isDestroyed()) {
            throw new Error('The Electron main window is not available.');
        }

        const windowHandle = App.mainWindow.getNativeWindowHandle();
        if (this.isInvalidLinuxWaylandWindowHandle(windowHandle)) {
            throw new Error(
                'Embedded MPV on Linux requires Electron to run under X11 or Xwayland. Native Wayland embedding is not supported yet. Start IPTVnator with --ozone-platform=x11.'
            );
        }

        return windowHandle;
    }

    private reserveRecordingTargetPath(
        directory: string,
        title: string
    ): string {
        const baseName = this.sanitizeRecordingFileName(title);
        const timestamp = this.formatRecordingTimestamp(new Date());
        let candidate = path.join(directory, `${baseName}-${timestamp}.ts`);
        let suffix = 2;

        while (true) {
            try {
                const fd = openSync(candidate, 'wx');
                closeSync(fd);
                return candidate;
            } catch (error) {
                if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
                    candidate = path.join(
                        directory,
                        `${baseName}-${timestamp}-${suffix}.ts`
                    );
                    suffix += 1;
                    continue;
                }

                throw error;
            }
        }
    }

    private releaseReservedRecordingTargetPath(targetPath: string): void {
        try {
            unlinkSync(targetPath);
        } catch {
            // Ignore cleanup failures; the start error is more useful.
        }
    }

    private createClosedRecordingState(
        recording?: EmbeddedMpvRecordingState
    ): EmbeddedMpvRecordingState {
        return {
            active: false,
            ...(recording?.targetPath
                ? { targetPath: recording.targetPath }
                : {}),
            ...(recording?.error ? { error: recording.error } : {}),
        };
    }

    private sanitizeRecordingFileName(title: string): string {
        const normalized = title
            // Control characters are invalid in file names on Windows; the
            // range is matched intentionally.
            // eslint-disable-next-line no-control-regex
            .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_')
            .replace(/\s+/g, ' ')
            .trim();
        return (normalized || 'IPTVnator recording').slice(0, 120);
    }

    private formatRecordingTimestamp(date: Date): string {
        const parts = [
            date.getFullYear(),
            date.getMonth() + 1,
            date.getDate(),
            date.getHours(),
            date.getMinutes(),
            date.getSeconds(),
        ].map((part) => String(part).padStart(2, '0'));

        return `${parts[0]}${parts[1]}${parts[2]}-${parts[3]}${parts[4]}${parts[5]}`;
    }

    private assertEmbeddedMpvEnabled(): void {
        if (!isEmbeddedMpvFeatureEnabled()) {
            throw new Error(
                `Embedded MPV is disabled. Set ${EMBEDDED_MPV_EXPERIMENT_ENV}=1 to enable the local desktop harness, or use a packaged build with the bundled runtime.`
            );
        }
    }

    private isUnsupportedLinuxDisplayServer(): boolean {
        if (process.platform !== 'linux' || !process.env.WAYLAND_DISPLAY) {
            return false;
        }

        return !process.env.DISPLAY || !this.isLinuxX11OzoneRequested();
    }

    private isLinuxX11OzoneRequested(): boolean {
        return (
            app.commandLine.getSwitchValue('ozone-platform').toLowerCase() ===
            'x11'
        );
    }

    private getMissingLinuxMpvExecutableReason(): string | null {
        if (process.platform !== 'linux') {
            return null;
        }

        if (this.cachedLinuxMpvExecutableReason !== undefined) {
            return this.cachedLinuxMpvExecutableReason;
        }

        const result = spawnSync('mpv', ['--version'], {
            stdio: 'ignore',
            timeout: 3000,
        });
        this.cachedLinuxMpvExecutableReason =
            result.status === 0 ? null : this.getLinuxMpvMissingMessage();
        return this.cachedLinuxMpvExecutableReason;
    }

    private getLinuxMpvMissingMessage(): string {
        // Flatpak/Snap sandboxes cannot see a host-installed mpv, so telling
        // the user to install it would send them down a dead end.
        if (process.env.FLATPAK_ID || process.env.SNAP) {
            return 'Embedded MPV is not available in sandboxed Flatpak/Snap packages because they cannot access a system mpv executable. Use the built-in player, or install the .deb/.rpm/AppImage package to enable Embedded MPV.';
        }

        return 'Embedded MPV on Linux requires the mpv executable on PATH. Install the mpv package for your distribution and restart IPTVnator.';
    }

    private isInvalidLinuxWaylandWindowHandle(windowHandle: Buffer): boolean {
        if (
            process.platform !== 'linux' ||
            !process.env.WAYLAND_DISPLAY ||
            !process.env.DISPLAY
        ) {
            return false;
        }

        if (windowHandle.length === 0) {
            return false;
        }

        const windowHandleValue =
            windowHandle.length >= 4
                ? windowHandle.readUInt32LE(0)
                : windowHandle.readUIntLE(0, windowHandle.length);
        return windowHandleValue <= 1;
    }

    private getAddon(): NativeEmbeddedMpvAddon {
        if (this.isFrameCopyEngineActive()) {
            return this.getFrameCopyAdapter();
        }

        if (this.addon) {
            return this.addon;
        }

        if (this.addonLoadError) {
            throw this.addonLoadError;
        }

        const candidatePaths = this.getAddonCandidatePaths();

        const existingCandidatePaths = candidatePaths.filter((candidatePath) =>
            existsSync(candidatePath)
        );

        if (existingCandidatePaths.length === 0) {
            this.addonLoadError = new Error(
                [
                    'Unable to locate the embedded MPV native addon.',
                    ...candidatePaths.map(
                        (candidatePath) => `- ${candidatePath}`
                    ),
                ].join('\n')
            );
            throw this.addonLoadError;
        }

        const loadErrors: string[] = [];
        for (const candidatePath of existingCandidatePaths) {
            try {
                this.addon = this.loadAddonModule(
                    candidatePath
                ) as NativeEmbeddedMpvAddon;
                return this.addon;
            } catch (error) {
                loadErrors.push(
                    `${candidatePath}: ${
                        error instanceof Error ? error.message : String(error)
                    }`
                );
            }
        }

        this.addonLoadError = new Error(
            [
                'Unable to load the embedded MPV native addon.',
                ...loadErrors.map((error) => `- ${error}`),
            ].join('\n')
        );
        throw this.addonLoadError;
    }

    private getAddonCandidatePaths(): string[] {
        return getEmbeddedMpvAddonCandidatePaths();
    }

    private readUnavailableReason(candidatePaths: string[]): string | null {
        for (const candidatePath of candidatePaths) {
            const unavailablePath = path.join(
                path.dirname(candidatePath),
                'embedded-mpv-unavailable.txt'
            );

            if (existsSync(unavailablePath)) {
                return readFileSync(unavailablePath, 'utf8').trim();
            }
        }

        return null;
    }

    private getMissingRuntimeReason(addonPath: string): string | null {
        const nativeDir = path.dirname(addonPath);
        const runtimeCandidates = this.getRuntimeLibraryCandidates(nativeDir);

        if (runtimeCandidates.length === 0) {
            return null;
        }

        if (!runtimeCandidates.some((candidate) => existsSync(candidate))) {
            return [
                'Embedded MPV runtime is incomplete. Missing one of:',
                ...runtimeCandidates.map((candidate) => `- ${candidate}`),
            ].join('\n');
        }

        return null;
    }

    private getRuntimeLibraryCandidates(nativeDir: string): string[] {
        switch (process.platform) {
            case 'darwin':
                return [
                    path.join(nativeDir, 'lib', 'libmpv.2.dylib'),
                    path.join(nativeDir, 'lib', 'libmpv.dylib'),
                ];
            case 'win32':
                return [
                    path.join(nativeDir, 'lib', 'mpv-2.dll'),
                    path.join(nativeDir, 'lib', 'libmpv-2.dll'),
                    path.join(nativeDir, 'mpv-2.dll'),
                    path.join(nativeDir, 'libmpv-2.dll'),
                    path.join(nativeDir, 'lib', 'mpv.dll'),
                    path.join(nativeDir, 'lib', 'libmpv.dll'),
                    path.join(nativeDir, 'mpv.dll'),
                    path.join(nativeDir, 'libmpv.dll'),
                ];
            case 'linux':
                return [];
            default:
                return [];
        }
    }
}

export const embeddedMpvNativeService = new EmbeddedMpvNativeService();
