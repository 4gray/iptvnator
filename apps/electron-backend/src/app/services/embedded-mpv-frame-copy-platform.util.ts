import { app } from 'electron';
import { accessSync, constants as fsConstants, statSync } from 'fs';
import path from 'path';
import { probeEmbeddedMpvFrameCopyRuntime } from './embedded-mpv-frame-copy-runtime';
import type {
    EmbeddedMpvFrameCopyManifestContract,
    EmbeddedMpvFrameCopyRuntimeResult,
} from './embedded-mpv-frame-copy-runtime';
import { isTruthy } from './embedded-mpv-runtime-policy.util';

/** Requests the engine; the only way to reach it on Intel Macs. */
export const EMBEDDED_MPV_FRAME_COPY_ENV =
    'IPTVNATOR_ENABLE_EMBEDDED_MPV_FRAME_COPY';

/**
 * Platform gate + helper discovery for the embedded MPV frame-copy engine,
 * shared by startup, the runtime service, and the frame-copy adapter so
 * sandbox and engine decisions cannot drift. These helpers must remain
 * callable before app.whenReady().
 *
 * macOS: Apple Silicon by default (owner decision 2026-07-10). Intel Macs keep
 * the docked native engine unless the env var asks for frame-copy: a switch
 * for testers until it has been tried on real Intel GPUs. Linux: x64 only —
 * official packages validate a profile manifest and run the helper's bounded EGL/libmpv capability probe;
 * ARM packages remain honestly unavailable. Windows: any arch with a helper
 * binary (WGL offscreen render; in practice x64, the only vendored runtime)
 * — the helper-presence check below is the real gate.
 */
export function isFrameCopyPlatformSupported(): boolean {
    return (
        (process.platform === 'linux' && process.arch === 'x64') ||
        process.platform === 'win32' ||
        (process.platform === 'darwin' &&
            (process.arch === 'arm64' ||
                (process.arch === 'x64' &&
                    isTruthy(process.env[EMBEDDED_MPV_FRAME_COPY_ENV]))))
    );
}

function dedupeDefinedPaths(paths: Array<string | undefined>): string[] {
    return [
        ...new Set(paths.filter((value): value is string => Boolean(value))),
    ];
}

function getLocalBuildAddonPath(): string {
    return path.resolve(
        process.cwd(),
        'apps/electron-backend/native/build/Release/embedded_mpv.node'
    );
}

function getDistAddonPaths(): string[] {
    return [
        path.resolve(__dirname, 'native/embedded_mpv.node'),
        path.resolve(__dirname, '../../native/embedded_mpv.node'),
    ];
}

function getPackagedAddonPaths(): string[] {
    const resourcesPath = (
        process as NodeJS.Process & { resourcesPath?: string }
    ).resourcesPath;
    return dedupeDefinedPaths([
        resourcesPath
            ? path.resolve(
                  resourcesPath,
                  'app.asar.unpacked',
                  'electron-backend',
                  'native',
                  'embedded_mpv.node'
              )
            : undefined,
        app.getAppPath()
            ? path.join(
                  path.dirname(app.getAppPath()),
                  'app.asar.unpacked',
                  'electron-backend',
                  'native',
                  'embedded_mpv.node'
              )
            : undefined,
    ]);
}

/** Candidate locations of the embedded MPV addon, most likely first. */
export function getEmbeddedMpvAddonCandidatePaths(): string[] {
    const localBuildAddonPath = getLocalBuildAddonPath();
    const distAddonPaths = getDistAddonPaths();
    const packagedAddonPaths = getPackagedAddonPaths();

    return dedupeDefinedPaths(
        app.isPackaged
            ? packagedAddonPaths
            : [localBuildAddonPath, ...distAddonPaths, ...packagedAddonPaths]
    );
}

/**
 * Resolve the first executable frame-copy helper with a readable regular-file
 * frame reader beside it. Both artifacts are required before the engine may
 * relax the renderer sandbox. Windows uses the `.exe` helper name; X_OK is an
 * existence check there, while POSIX platforms also require the execute bit.
 */
export function resolveFrameCopyHelperPath(): string | null {
    // Packaged startup must never fall through to cwd/dist development
    // artifacts: doing so would let a writable launch directory supply the
    // executable that causes BrowserWindow sandbox relaxation.
    const addonCandidates = app.isPackaged
        ? getPackagedAddonPaths()
        : [getLocalBuildAddonPath(), ...getDistAddonPaths()];
    const helperFileName =
        process.platform === 'win32'
            ? 'iptvnator_mpv_helper.exe'
            : 'iptvnator_mpv_helper';
    return (
        addonCandidates
            .map((candidatePath) => path.dirname(candidatePath))
            .map((nativeDir) => ({
                helper: path.join(nativeDir, helperFileName),
                reader: path.join(nativeDir, 'embedded_mpv_frame_reader.node'),
            }))
            .find(({ helper, reader }) => {
                try {
                    accessSync(helper, fsConstants.X_OK);
                    accessSync(reader, fsConstants.R_OK);
                    if (
                        !statSync(helper).isFile() ||
                        !statSync(reader).isFile()
                    ) {
                        return false;
                    }
                    return true;
                } catch {
                    return false;
                }
            })?.helper ?? null
    );
}

type FrameCopyRuntimeProbe = (
    helperPath: string,
    manifestContract: EmbeddedMpvFrameCopyManifestContract
) => EmbeddedMpvFrameCopyRuntimeResult;

export type FrameCopyRuntimeAvailability =
    EmbeddedMpvFrameCopyRuntimeResult | { usable: true };

let cachedDefaultRuntimeAvailability: FrameCopyRuntimeAvailability | undefined;

export function getFrameCopyRuntimeAvailability(
    resolveHelper: () => string | null = resolveFrameCopyHelperPath,
    probeRuntime: FrameCopyRuntimeProbe = probeEmbeddedMpvFrameCopyRuntime
): FrameCopyRuntimeAvailability {
    const usesProcessDecision =
        resolveHelper === resolveFrameCopyHelperPath &&
        probeRuntime === probeEmbeddedMpvFrameCopyRuntime;
    if (usesProcessDecision && cachedDefaultRuntimeAvailability !== undefined) {
        return cachedDefaultRuntimeAvailability;
    }

    let availability: FrameCopyRuntimeAvailability;
    if (!isFrameCopyPlatformSupported()) {
        availability = {
            usable: false,
            reason:
                process.platform === 'linux' || process.platform === 'darwin'
                    ? 'unsupported-architecture'
                    : 'unsupported-platform',
        };
    } else {
        const helperPath = resolveHelper();
        if (!helperPath) {
            availability = {
                usable: false,
                reason: 'runtime-artifact-missing',
            };
        } else if (process.platform !== 'linux') {
            availability = { usable: true };
        } else {
            try {
                // app.isPackaged is the trusted boundary. Environment flags
                // can request the feature, but cannot weaken its manifest
                // contract or make development artifacts package-trusted.
                availability = probeRuntime(
                    helperPath,
                    app.isPackaged ? 'packaged' : 'development'
                );
            } catch {
                availability = {
                    usable: false,
                    reason: 'runtime-probe-internal-error',
                };
            }
        }
    }
    if (usesProcessDecision) {
        cachedDefaultRuntimeAvailability = availability;
    }
    return availability;
}

export function isFrameCopyRuntimeUsable(
    resolveHelper: () => string | null = resolveFrameCopyHelperPath,
    probeRuntime: FrameCopyRuntimeProbe = probeEmbeddedMpvFrameCopyRuntime
): boolean {
    return getFrameCopyRuntimeAvailability(resolveHelper, probeRuntime).usable;
}

/**
 * Frame-copy is the default Embedded MPV engine wherever its runtime is
 * usable, for users whose saved player is Embedded MPV: the engine relaxes
 * the window sandbox, so nobody else pays for it. It stays off when the user
 * chose the native-view compatibility mode, and an explicitly set env var
 * (including `0`) is left to decide on its own. The runtime probe runs only
 * when none of those settled it.
 */
export function shouldUseFrameCopyEngineByDefault(
    choice: { embeddedMpvSelected: boolean; nativeViewRequested: boolean },
    explicitEnv: string | undefined,
    runtimeUsable: () => boolean = isFrameCopyRuntimeUsable
): boolean {
    return (
        explicitEnv === undefined &&
        choice.embeddedMpvSelected &&
        !choice.nativeViewRequested &&
        runtimeUsable()
    );
}

/**
 * Whether Embedded MPV counts as the saved player when the window is
 * created. Until the renderer has reported the player once (`recorded` is
 * still unset on the first launch after updating), an earlier frame-copy
 * opt-in stands in for it, so those users do not fall back to native-view
 * for one launch.
 */
export function isEmbeddedMpvSelectedAtLaunch(
    recorded: boolean | undefined,
    legacyFrameCopyOptIn: boolean | undefined
): boolean {
    return recorded ?? legacyFrameCopyOptIn === true;
}
