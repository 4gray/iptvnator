import { EmbeddedMpvBounds } from '@iptvnator/shared/interfaces';
import { createLinuxFrameCopyHelperLaunch } from './embedded-mpv-frame-copy-runtime';
import type {
    EmbeddedMpvFrameCopyRuntimeMode,
    LinuxFrameCopyHelperLaunchFileSystem,
} from './embedded-mpv-frame-copy-runtime';

/**
 * Resolves how a frame-copy helper process is launched: the offscreen render
 * size in device pixels, and — on Linux — the sanitized loader environment and
 * graphics-provider wrapper the validated runtime requires.
 */

export interface FrameCopyHelperSpawnRequest {
    bounds: EmbeddedMpvBounds;
    environment?: NodeJS.ProcessEnv;
    helperLaunchFileSystem?: LinuxFrameCopyHelperLaunchFileSystem;
    helperPath: string;
    initialVolume?: number;
    /** The session's libmpv options; only read to respect a user override. */
    mpvOptions?: readonly string[];
    /** The session's setting (`!Settings.embeddedMpvScreenResolution`). */
    renderAtVideoSize?: boolean;
    resolveRuntimeMode: () => EmbeddedMpvFrameCopyRuntimeMode | null;
    scale: number;
    sessionId: string;
}

export interface FrameCopyHelperSpawnPlan {
    args: string[];
    command: string;
    env?: NodeJS.ProcessEnv;
    height: number;
    width: number;
}

/**
 * Whether the helper renders at the video's own size while no subtitles are
 * shown. The setting decides; `IPTVNATOR_EMBEDDED_MPV_FRAME_COPY_VIDEO_SIZE`
 * (`1`/`0`) overrides it for diagnostics and measurements. See "Frame-Copy
 * Engine" in docs/architecture/embedded-mpv-native.md.
 */
function isFrameCopyVideoSizeRenderingEnabled(
    setting: boolean,
    environment: NodeJS.ProcessEnv
): boolean {
    const override = environment.IPTVNATOR_EMBEDDED_MPV_FRAME_COPY_VIDEO_SIZE;
    if (override === '1') return true;
    if (override === '0') return false;
    return setting;
}

/**
 * Kill switch for zero-copy VideoToolbox decoding on macOS: the copying
 * decoder is what `hwdec=auto` selected before the runtime had the interop.
 * The native-view addon reads the same variable.
 */
export function frameCopyHwdecArgs(
    platform: NodeJS.Platform,
    environment: NodeJS.ProcessEnv
): string[] {
    return platform === 'darwin' &&
        environment.IPTVNATOR_DISABLE_EMBEDDED_MPV_ZERO_COPY_DECODING === '1'
        ? ['--hwdec', 'videotoolbox-copy']
        : [];
}

/**
 * macOS: let the helper render sources wider than BT.709 (Display P3,
 * BT.2020, HDR) into Display P3; it announces each switch with a
 * `color-space` event so the pump can tag the canvas to match. BT.709
 * sources keep the plain sRGB path. A user's own `target-prim` turns this
 * off, which is also how the previous output is restored.
 */
export function frameCopyWideGamutArgs(
    platform: NodeJS.Platform,
    mpvOptions: readonly string[] = []
): string[] {
    return platform === 'darwin' &&
        !mpvOptions.some((option) => option.startsWith('target-prim='))
        ? ['--wide-gamut', 'display-p3']
        : [];
}

export function resolveFrameCopyHelperSpawn(
    request: FrameCopyHelperSpawnRequest
): FrameCopyHelperSpawnPlan {
    const {
        bounds,
        environment,
        helperLaunchFileSystem,
        helperPath,
        initialVolume,
        mpvOptions,
        renderAtVideoSize,
        resolveRuntimeMode,
        scale,
        sessionId,
    } = request;

    const width = Math.max(16, Math.round(bounds.width * scale));
    const height = Math.max(16, Math.round(bounds.height * scale));
    const helperArgs = [
        '--shm-base',
        `/${sessionId}`,
        '--width',
        String(width),
        '--height',
        String(height),
        '--volume',
        String(Math.min(Math.max(initialVolume ?? 1, 0), 1)),
        // Lip-sync compensation for the video path's added latency
        // (~10 ms measured on M1 Pro); tunable until calibration
        // lands, see the architecture doc.
        ...(process.env.IPTVNATOR_EMBEDDED_MPV_AUDIO_DELAY
            ? ['--audio-delay', process.env.IPTVNATOR_EMBEDDED_MPV_AUDIO_DELAY]
            : []),
        // Session options follow as the first stdin line (see
        // buildMpvOptionsPreamble), never as arguments `ps` could read.
        '--mpv-options-stdin',
        // Render at the video's own size (capped at the viewport) while no
        // subtitles are shown and let the canvas scale it up.
        ...(isFrameCopyVideoSizeRenderingEnabled(
            renderAtVideoSize === true,
            process.env
        )
            ? ['--render-at-video-size']
            : []),
        // Kill switch: publish each frame when the next one renders, as the
        // helper did before (tools/kill-switches/kill-switches.json).
        ...(process.env.IPTVNATOR_EMBEDDED_MPV_FRAME_COPY_DEFERRED_PUBLISH ===
        '1'
            ? ['--deferred-publish']
            : []),
        ...frameCopyHwdecArgs(process.platform, process.env),
        ...frameCopyWideGamutArgs(process.platform, mpvOptions),
    ];

    if (process.platform !== 'linux') {
        return { args: helperArgs, command: helperPath, height, width };
    }

    const runtimeMode = resolveRuntimeMode();
    if (!runtimeMode) {
        throw new Error(
            'A validated Linux frame-copy runtime is not available.'
        );
    }
    const launch = createLinuxFrameCopyHelperLaunch({
        environment: environment ?? process.env,
        helperPath,
        helperArgs,
        runtimeMode,
        fileSystem: helperLaunchFileSystem,
    });
    if (!launch.usable) {
        throw new Error(
            'The connected Snap graphics provider is not available.'
        );
    }

    return {
        args: launch.args,
        command: launch.command,
        env: launch.env,
        height,
        width,
    };
}
