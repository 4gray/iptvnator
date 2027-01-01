import path from 'path';
import {
    ExternalPlayerName,
    parseExternalPlayerArguments,
    type ExternalPlayerArgumentsInput,
} from '@iptvnator/shared/interfaces';
import { existsSync, readdirSync } from 'fs';
import {
    defaultExternalPlayerPaths,
    VLC_CASKROOM_PATH,
} from './external-player-default-paths';
import { externalMpvHwdecArguments } from './external-mpv-hwdec';

export type PathExists = (path: string) => boolean;
type ReadDirectory = (path: string) => string[];

type ExternalPlayerLaunchMode = 'direct' | 'flatpak-host';

export interface PlayerPathOptions {
    platform?: NodeJS.Platform;
    isFlatpak?: boolean;
    pathExists?: PathExists;
    readDirectory?: ReadDirectory;
}

export interface ExternalPlayerLaunchContext {
    mode: ExternalPlayerLaunchMode;
    playerPath: string;
    command: string;
    argsPrefix: string[];
}

export interface ExternalPlayerSpawnSpec {
    mode: ExternalPlayerLaunchMode;
    playerPath: string;
    command: string;
    args: string[];
    /** Replaces the inherited environment when set. */
    env?: NodeJS.ProcessEnv;
}

export function isRunningInFlatpak(
    pathExists: PathExists = existsSync,
    platform: NodeJS.Platform = process.platform
): boolean {
    return platform === 'linux' && pathExists('/.flatpak-info');
}

export function normalizeCustomPlayerPath(
    value: string | null | undefined
): string | null {
    const trimmedValue = value?.trim();
    return trimmedValue ? trimmedValue : null;
}

export function normalizePlayerPathForStore(
    value: string | null | undefined
): string {
    return normalizeCustomPlayerPath(value) ?? '';
}

const macOSAppBundleExecutableNames: Record<ExternalPlayerName, string> = {
    mpv: 'mpv',
    vlc: 'VLC',
};

function getMacOSAppBundleExecutableName(player: ExternalPlayerName): string {
    return macOSAppBundleExecutableNames[player];
}

function removeTrailingPathSeparators(value: string): string {
    return value.replace(/[\\/]+$/, '') || value;
}

function resolveMacOSAppBundlePlayerPath(
    player: ExternalPlayerName,
    playerPath: string,
    platform: NodeJS.Platform
): string {
    if (platform !== 'darwin') {
        return playerPath;
    }

    const appBundlePath = removeTrailingPathSeparators(playerPath);

    if (!/\.app$/i.test(appBundlePath)) {
        return playerPath;
    }

    // .app bundle paths are always POSIX, even when a darwin platform is
    // simulated on a win32 host in tests.
    return path.posix.join(
        appBundlePath,
        'Contents',
        'MacOS',
        getMacOSAppBundleExecutableName(player)
    );
}

function getDefaultPlayerPath(
    player: ExternalPlayerName,
    options: PlayerPathOptions = {}
): string {
    const {
        platform = process.platform,
        isFlatpak = isRunningInFlatpak(),
        pathExists = existsSync,
        readDirectory = readdirSync,
    } = options;

    if (platform === 'linux' && isFlatpak) {
        return player;
    }

    if (player === 'mpv') {
        return getDefaultMpvPath({
            platform,
            isFlatpak,
            pathExists,
            readDirectory,
        });
    }

    return getDefaultVlcPath({
        platform,
        isFlatpak,
        pathExists,
        readDirectory,
    });
}

export function resolveExternalPlayerLaunchContext(
    player: ExternalPlayerName,
    customPlayerPath?: string,
    options: PlayerPathOptions = {}
): ExternalPlayerLaunchContext {
    const {
        platform = process.platform,
        isFlatpak = isRunningInFlatpak(),
        pathExists = existsSync,
        readDirectory = readdirSync,
    } = options;
    const playerPath =
        normalizeCustomPlayerPath(customPlayerPath) ??
        getDefaultPlayerPath(player, {
            platform,
            isFlatpak,
            pathExists,
            readDirectory,
        });
    const resolvedPlayerPath = resolveMacOSAppBundlePlayerPath(
        player,
        playerPath,
        platform
    );

    if (platform === 'linux' && isFlatpak) {
        return {
            mode: 'flatpak-host',
            playerPath: resolvedPlayerPath,
            command: 'flatpak-spawn',
            argsPrefix: ['--host', '--watch-bus', resolvedPlayerPath],
        };
    }

    return {
        mode: 'direct',
        playerPath: resolvedPlayerPath,
        command: resolvedPlayerPath,
        argsPrefix: [],
    };
}

export function buildExternalPlayerSpawnSpec(
    launchContext: ExternalPlayerLaunchContext,
    playerArgs: string[]
): ExternalPlayerSpawnSpec {
    return {
        mode: launchContext.mode,
        playerPath: launchContext.playerPath,
        command: launchContext.command,
        args: [...launchContext.argsPrefix, ...playerArgs],
    };
}

export { parseExternalPlayerArguments };

const MPV_FORCE_WINDOW_ARGUMENT = '--force-window=yes';

/**
 * mpv only creates its window once it has video, so an audio-only radio
 * stream plays with no window to control it unless the window is forced. A
 * user argument decides the question itself: IPTVnator must not append its
 * own value after one, because mpv keeps the last occurrence.
 */
function mpvArgumentsSetForceWindow(
    customArguments: ExternalPlayerArgumentsInput
): boolean {
    return parseExternalPlayerArguments(customArguments).some(
        (argument) =>
            argument === '--force-window' ||
            argument === '--no-force-window' ||
            argument.startsWith('--force-window=')
    );
}

/**
 * A reused instance must stay alive between `loadfile` commands, so it idles
 * indefinitely. Every other socket-bridged launch only needs to idle until its
 * first `loadfile`: with `once`, mpv exits when that stream ends or fails, so
 * no windowless player is left behind and the exit handler sees the failure.
 */
function mpvIdleArgument(keepAlive: boolean): string {
    return keepAlive ? '--idle=yes' : '--idle=once';
}

export function buildFreshMpvArgs(
    socketPath: string | null,
    options: {
        /** Reused instances idle forever; one-off launches exit at the end. */
        keepAlive?: boolean;
        /** The local proxy bridge URL, when a manual proxy is active. */
        proxyUrl?: string;
        userAgent?: string;
        referer?: string;
        headerArgument?: string;
        title: string;
        startTime?: number;
        customArguments?: ExternalPlayerArgumentsInput;
        /** Locates a Windows `portable_config` for the hwdec default. */
        playerPath?: string;
    }
): string[] {
    const {
        keepAlive = false,
        proxyUrl,
        userAgent,
        referer,
        headerArgument,
        title,
        startTime,
        customArguments,
        playerPath,
    } = options;
    return [
        ...(socketPath
            ? [`--input-ipc-server=${socketPath}`, mpvIdleArgument(keepAlive)]
            : []),
        '--ytdl=no',
        ...(proxyUrl ? [`--http-proxy=${proxyUrl}`] : []),
        ...(mpvArgumentsSetForceWindow(customArguments)
            ? []
            : [MPV_FORCE_WINDOW_ARGUMENT]),
        ...(userAgent ? [`--user-agent=${userAgent}`] : []),
        ...(referer ? [`--referrer=${referer}`] : []),
        ...(headerArgument ? [`--http-header-fields=${headerArgument}`] : []),
        ...(title ? [`--force-media-title=${title}`] : []),
        ...(startTime ? [`--start=${startTime}`] : []),
        ...externalMpvHwdecArguments(customArguments, {
            playerPath,
            isFlatpak: isRunningInFlatpak(),
        }),
    ];
}

export function buildPlayerArgsWithCustomArguments(
    customArguments: ExternalPlayerArgumentsInput,
    playerArgs: string[]
): string[] {
    return [...parseExternalPlayerArguments(customArguments), ...playerArgs];
}

export function shouldReuseMpvInstance(
    requestedReuseInstance: boolean,
    isFlatpak: boolean = isRunningInFlatpak()
): boolean {
    return !isFlatpak && requestedReuseInstance;
}

export function shouldUseMpvSocketBridge(
    isFlatpak: boolean = isRunningInFlatpak()
): boolean {
    return !isFlatpak;
}

export function shouldReuseVlcInstance(
    requestedReuseInstance: boolean,
    isFlatpak: boolean = isRunningInFlatpak()
): boolean {
    return !isFlatpak && requestedReuseInstance;
}

export function getDefaultMpvPath(options: PlayerPathOptions = {}): string {
    const {
        platform = process.platform,
        isFlatpak = isRunningInFlatpak(),
        pathExists = existsSync,
    } = options;

    if (platform === 'linux' && isFlatpak) {
        return 'mpv';
    }

    return (
        defaultExternalPlayerPaths('mpv', platform).find(pathExists) ?? 'mpv'
    );
}

export function getDefaultVlcPath(options: PlayerPathOptions = {}): string {
    const {
        platform = process.platform,
        isFlatpak = isRunningInFlatpak(),
        pathExists = existsSync,
        readDirectory = readdirSync,
    } = options;

    if (platform === 'linux' && isFlatpak) {
        return 'vlc';
    }

    const caskEntries =
        platform === 'darwin' ? getHomebrewCaskVlcEntries(readDirectory) : [];
    return (
        defaultExternalPlayerPaths('vlc', platform, caskEntries).find(
            pathExists
        ) ?? 'vlc'
    );
}

function getHomebrewCaskVlcEntries(readDirectory: ReadDirectory): string[] {
    try {
        return readDirectory(VLC_CASKROOM_PATH);
    } catch {
        return [];
    }
}
