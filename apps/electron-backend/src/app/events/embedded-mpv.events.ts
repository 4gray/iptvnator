import { ipcMain } from 'electron';
import {
    EMBEDDED_MPV_ADD_SUBTITLE,
    EMBEDDED_MPV_CREATE_SESSION,
    EMBEDDED_MPV_DISPOSE_SESSION,
    EMBEDDED_MPV_GET_FRAME_SOURCE,
    EMBEDDED_MPV_LOAD_PLAYBACK,
    EMBEDDED_MPV_PREPARE,
    EMBEDDED_MPV_SEEK,
    EMBEDDED_MPV_SEEK_BY,
    EMBEDDED_MPV_SELECT_SUBTITLE_FILE,
    EMBEDDED_MPV_SET_ASPECT,
    EMBEDDED_MPV_SET_AUDIO_AHEAD,
    EMBEDDED_MPV_SET_DUCKING,
    EMBEDDED_MPV_SET_VIDEO_FIT,
    EMBEDDED_MPV_SET_AUDIO_TRACK,
    EMBEDDED_MPV_SET_BOUNDS,
    EMBEDDED_MPV_SET_FRAME_VISIBLE,
    EMBEDDED_MPV_SET_PAUSED,
    EMBEDDED_MPV_SET_SPEED,
    EMBEDDED_MPV_SET_SUBTITLE_DELAY,
    EMBEDDED_MPV_SET_SUBTITLE_STYLE,
    EMBEDDED_MPV_SET_PICTURE_ADJUSTMENTS,
    EMBEDDED_MPV_SET_SUBTITLE_TRACK,
    EMBEDDED_MPV_SET_VOLUME,
    EmbeddedMpvSubtitleStyle,
    EMBEDDED_MPV_GET_DEFAULT_RECORDING_FOLDER,
    EMBEDDED_MPV_SELECT_RECORDING_FOLDER,
    EMBEDDED_MPV_START_RECORDING,
    EMBEDDED_MPV_STOP_RECORDING,
    EMBEDDED_MPV_SUPPORT,
    EmbeddedMpvBounds,
    EmbeddedMpvRecordingStartOptions,
    ResolvedPortalPlayback,
} from '@iptvnator/shared/interfaces';
import {
    normalizePictureAdjustments,
    pictureAdjustmentsToMpvOptions,
} from '@iptvnator/shared/interfaces/picture-adjustments';
import {
    EmbeddedMpvNativeService,
    embeddedMpvNativeService,
} from '../services/embedded-mpv-native.service';
import { resolveHlsRedirectForEmbeddedMpv } from '../services/embedded-mpv-hls-redirect';
import { readEmbeddedMpvSessionOptions } from '../services/embedded-mpv-session-options';
import { adaptExternalStreamUserAgent } from './external-player-playback-request';
import {
    waitForLoginShellPath,
    whenLoginShellPathSettled,
} from '../startup/login-shell-path';
import { createLogger } from '@iptvnator/shared/logging';

const logger = createLogger('Embedded MPV');

export default class EmbeddedMpvEvents {
    static bootstrapEmbeddedMpvEvents(): Electron.IpcMain {
        return ipcMain;
    }
}

function getService(): EmbeddedMpvNativeService {
    return embeddedMpvNativeService;
}

/**
 * Registers an embedded-MPV IPC handler that logs failures in the main
 * process before rethrowing them to the renderer. The renderer swallows
 * these rejections (the next session snapshot resyncs its state), so
 * without main-side logging addon errors would be invisible.
 */
function handleEmbeddedMpv<Args extends unknown[]>(
    channel: string,
    handler: (...args: Args) => unknown
): void {
    ipcMain.handle(channel, async (_event, ...args: unknown[]) => {
        try {
            return await handler(...(args as Args));
        } catch (error) {
            logger.error(`${channel} handler failed:`, error);
            throw error;
        }
    });
}

/**
 * On Linux, support (and prepare, which checks support first) may run
 * `mpv --version` by bare name and cache the result, so it must see the
 * login shell PATH. Only that probe waits; nothing else here spawns by name.
 */
async function afterLoginShellPathIfProbing<T>(check: () => T): Promise<T> {
    if (
        !getService().willProbeLinuxMpvExecutable() ||
        (await waitForLoginShellPath())
    ) {
        return check();
    }
    // The lookup ran out of budget, so this probe sees the inherited PATH: a
    // missing mpv is answered as inconclusive, never as a verdict the
    // renderer may persist. Once the shell does answer, it is probed again.
    getService().markLinuxMpvExecutableProbeProvisional();
    void whenLoginShellPathSettled().then(() =>
        getService().forgetLinuxMpvExecutableProbe()
    );
    return check();
}

handleEmbeddedMpv(EMBEDDED_MPV_SUPPORT, () =>
    afterLoginShellPathIfProbing(() => getService().getSupport())
);

handleEmbeddedMpv(EMBEDDED_MPV_PREPARE, () =>
    afterLoginShellPathIfProbing(() => getService().prepareAddon())
);

handleEmbeddedMpv(
    EMBEDDED_MPV_CREATE_SESSION,
    (
        bounds: EmbeddedMpvBounds,
        title?: string,
        initialVolume?: number,
        subtitlesOff?: boolean,
        picture?: unknown
    ) => {
        // Apply an explicit Off at initialization; async sid and loadfile
        // commands can run out of order in libmpv. Picture adjustments
        // follow the user's extra options so the sliders stay authoritative
        // and the first frame is already adjusted.
        const options = readEmbeddedMpvSessionOptions();
        return getService().createSession(bounds, title, initialVolume, {
            ...options,
            extraOptions: [
                ...options.extraOptions,
                ...(picture === undefined
                    ? []
                    : pictureAdjustmentsToMpvOptions(
                          normalizePictureAdjustments(picture)
                      )),
                ...(subtitlesOff === true ? ['sid=no'] : []),
            ],
        });
    }
);

async function adaptEmbeddedStreamUserAgent(
    playback: ResolvedPortalPlayback
): Promise<ResolvedPortalPlayback> {
    if (!playback.streamUrl || playback.drm) {
        return playback;
    }
    const request = { ...playback, url: playback.streamUrl };
    const adapted = await adaptExternalStreamUserAgent(request);
    return adapted === request
        ? playback
        : {
              ...playback,
              userAgent: adapted.userAgent,
              headers: adapted.headers,
          };
}

/** Latest load per session: a slower redirect lookup must not win a zap. */
const latestLoadBySession = new Map<string, number>();
let loadSequence = 0;

handleEmbeddedMpv(
    EMBEDDED_MPV_LOAD_PLAYBACK,
    async (sessionId: string, playback: ResolvedPortalPlayback) => {
        const load = ++loadSequence;
        latestLoadBySession.set(sessionId, load);
        // Some reseller stream servers answer 401 to the QtEmbedded MAG UA;
        // reconnects reload the adapted playback, so they keep the short UA.
        const source = await adaptEmbeddedStreamUserAgent(playback);
        // libmpv resolves relative HLS URIs against the pre-redirect URL
        // (#1688), so hand it the redirect target instead.
        const resolved = await resolveHlsRedirectForEmbeddedMpv(source);
        if (latestLoadBySession.get(sessionId) !== load) {
            return;
        }
        latestLoadBySession.delete(sessionId);
        getService().loadPlayback(sessionId, resolved, source);
    }
);

handleEmbeddedMpv(
    EMBEDDED_MPV_SET_BOUNDS,
    (sessionId: string, bounds: EmbeddedMpvBounds) =>
        getService().setBounds(sessionId, bounds)
);

handleEmbeddedMpv(
    EMBEDDED_MPV_SET_PAUSED,
    (sessionId: string, paused: boolean) =>
        getService().setPaused(sessionId, paused)
);

handleEmbeddedMpv(EMBEDDED_MPV_SEEK, (sessionId: string, seconds: number) =>
    getService().seek(sessionId, seconds)
);

handleEmbeddedMpv(
    EMBEDDED_MPV_SEEK_BY,
    (sessionId: string, deltaSeconds: number) =>
        getService().seekBy(sessionId, deltaSeconds)
);

handleEmbeddedMpv(
    EMBEDDED_MPV_SET_VOLUME,
    (sessionId: string, volume: number) =>
        getService().setVolume(sessionId, volume)
);

handleEmbeddedMpv(
    EMBEDDED_MPV_SET_AUDIO_TRACK,
    (sessionId: string, trackId: number) =>
        getService().setAudioTrack(sessionId, trackId)
);

handleEmbeddedMpv(
    EMBEDDED_MPV_SET_SUBTITLE_TRACK,
    (sessionId: string, trackId: number) =>
        getService().setSubtitleTrack(sessionId, trackId)
);

handleEmbeddedMpv(
    EMBEDDED_MPV_ADD_SUBTITLE,
    (sessionId: string, filePath: string) =>
        getService().addSubtitle(sessionId, filePath)
);

handleEmbeddedMpv(
    EMBEDDED_MPV_SET_SUBTITLE_DELAY,
    (sessionId: string, seconds: number) =>
        getService().setSubtitleDelay(sessionId, seconds)
);

handleEmbeddedMpv(
    EMBEDDED_MPV_SET_SUBTITLE_STYLE,
    (sessionId: string, style: EmbeddedMpvSubtitleStyle) =>
        getService().setSubtitleStyle(sessionId, style)
);

handleEmbeddedMpv(
    EMBEDDED_MPV_SET_PICTURE_ADJUSTMENTS,
    (sessionId: string, values: unknown) =>
        getService().setPictureAdjustments(sessionId, values)
);

handleEmbeddedMpv(EMBEDDED_MPV_SELECT_SUBTITLE_FILE, () =>
    getService().selectSubtitleFile()
);

handleEmbeddedMpv(EMBEDDED_MPV_SET_SPEED, (sessionId: string, speed: number) =>
    getService().setSpeed(sessionId, speed)
);

handleEmbeddedMpv(
    EMBEDDED_MPV_SET_VIDEO_FIT,
    (sessionId: string, mode: 'original' | 'crop' | 'stretch') =>
        getService().setVideoFit(sessionId, mode)
);

handleEmbeddedMpv(
    EMBEDDED_MPV_SET_ASPECT,
    (sessionId: string, aspect: string) =>
        getService().setAspect(sessionId, aspect)
);

handleEmbeddedMpv(
    EMBEDDED_MPV_START_RECORDING,
    (sessionId: string, options: EmbeddedMpvRecordingStartOptions) =>
        getService().startRecording(sessionId, options)
);

handleEmbeddedMpv(EMBEDDED_MPV_STOP_RECORDING, (sessionId: string) =>
    getService().stopRecording(sessionId)
);

handleEmbeddedMpv(EMBEDDED_MPV_GET_DEFAULT_RECORDING_FOLDER, () =>
    getService().getDefaultRecordingFolder()
);

handleEmbeddedMpv(EMBEDDED_MPV_SELECT_RECORDING_FOLDER, () =>
    getService().selectRecordingFolder()
);

handleEmbeddedMpv(EMBEDDED_MPV_DISPOSE_SESSION, (sessionId: string) =>
    getService().disposeSession(sessionId)
);

handleEmbeddedMpv(EMBEDDED_MPV_GET_FRAME_SOURCE, (sessionId: string) =>
    getService().getFrameSource(sessionId)
);

handleEmbeddedMpv(
    EMBEDDED_MPV_SET_FRAME_VISIBLE,
    (sessionId: string, visible: boolean) => {
        if (typeof sessionId !== 'string' || typeof visible !== 'boolean') {
            throw new Error('Invalid embedded MPV frame visibility request.');
        }
        getService().setFrameVisible(sessionId, visible);
    }
);

handleEmbeddedMpv(
    EMBEDDED_MPV_SET_AUDIO_AHEAD,
    (sessionId: string, enabled: boolean) => {
        if (typeof sessionId !== 'string' || typeof enabled !== 'boolean') {
            throw new Error('Invalid embedded MPV audio request.');
        }
        getService().setAudioAhead(sessionId, enabled);
    }
);

handleEmbeddedMpv(
    EMBEDDED_MPV_SET_DUCKING,
    (sessionId: string, level: number) => {
        if (typeof sessionId !== 'string' || !Number.isFinite(level)) {
            throw new Error('Invalid embedded MPV ducking request.');
        }
        getService().setDucking(sessionId, Math.max(0, Math.min(1, level)));
    }
);

export function shutdownEmbeddedMpv(): void {
    getService().shutdown();
}
