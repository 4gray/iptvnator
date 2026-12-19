import { existsSync, readFileSync } from 'fs';
import os from 'os';
import path from 'path';
import {
    parseExternalPlayerArguments,
    type ExternalPlayerArgumentsInput,
} from '@iptvnator/shared/interfaces';

/** Kill switch: `1` keeps mpv's own default (`hwdec=no`). Remove by 2027-03. */
export const DISABLE_EXTERNAL_MPV_HWDEC_ENV =
    'IPTVNATOR_DISABLE_EXTERNAL_MPV_HWDEC';
export const EXTERNAL_MPV_HWDEC_ARGUMENT = '--hwdec=auto-safe';

export interface ExternalMpvHwdecOptions {
    env?: NodeJS.ProcessEnv;
    platform?: NodeJS.Platform;
    homeDir?: string;
    playerPath?: string;
    /** mpv runs on the Flatpak host, whose config this app cannot read. */
    isFlatpak?: boolean;
    readFile?: (filePath: string) => string;
    pathExists?: (filePath: string) => boolean;
}

/** `hwdec=…`, `hwdec`, `no-hwdec`, optionally written with a `--` prefix. */
const CONFIG_HWDEC_LINE = /^\s*(?:--)?(?:no-)?hwdec\s*(?:=|$)/m;

/**
 * mpv decodes in software unless `hwdec` is set, which costs 100–330 mW of CPU
 * per stream. The user's own choice wins: a `hwdec` in the custom arguments
 * or in the `mpv.conf` mpv will read keeps IPTVnator from adding one, because
 * the command line would override the config file. When that config cannot be
 * located, nothing is added.
 */
export function externalMpvHwdecArguments(
    customArguments: ExternalPlayerArgumentsInput,
    options: ExternalMpvHwdecOptions = {}
): string[] {
    const env = options.env ?? process.env;
    if (env[DISABLE_EXTERNAL_MPV_HWDEC_ENV] === '1') return [];
    const args = parseExternalPlayerArguments(customArguments);
    if (args.some(isHwdecArgument)) return [];
    if (args.includes('--no-config')) return [EXTERNAL_MPV_HWDEC_ARGUMENT];
    if (options.isFlatpak) return [];
    const configDir = args
        .find((argument) => argument.startsWith('--config-dir='))
        ?.slice('--config-dir='.length);
    const files = configDir
        ? [pathFor(options).join(configDir, 'mpv.conf')]
        : mpvConfigFiles(options);
    if (!files) return [];
    return files.some((file) => configSetsHwdec(file, options))
        ? []
        : [EXTERNAL_MPV_HWDEC_ARGUMENT];
}

function isHwdecArgument(argument: string): boolean {
    return (
        argument === '--hwdec' ||
        argument === '--no-hwdec' ||
        argument.startsWith('--hwdec=')
    );
}

// shortcut: any hwdec line counts, even inside a profile, while an `include`d
// file or a config under mpv's install prefix is not read; parse those only
// if a user reports a wrong default.
function configSetsHwdec(
    filePath: string,
    options: ExternalMpvHwdecOptions
): boolean {
    const readFile =
        options.readFile ?? ((file: string) => readFileSync(file, 'utf8'));
    try {
        return CONFIG_HWDEC_LINE.test(readFile(filePath));
    } catch {
        return false;
    }
}

function pathFor(options: ExternalMpvHwdecOptions): path.PlatformPath {
    return (options.platform ?? process.platform) === 'win32'
        ? path.win32
        : path.posix;
}

/**
 * The locations mpv reads `mpv.conf` from, per its manual (FILES). `null`
 * when they cannot be known: a Windows mpv whose folder, which may hold a
 * `portable_config`, is not found.
 */
export function mpvConfigFiles(
    options: ExternalMpvHwdecOptions = {}
): string[] | null {
    const env = options.env ?? process.env;
    const platform = options.platform ?? process.platform;
    const home = options.homeDir ?? os.homedir();
    const p = pathFor(options);
    const dirs: string[] = [];
    if (env['MPV_HOME']) dirs.push(env['MPV_HOME']);
    if (platform === 'win32') {
        const exe = resolveWindowsPlayer(options);
        if (!exe) return null;
        dirs.push(p.join(p.dirname(exe), 'portable_config'));
        if (env['APPDATA']) dirs.push(p.join(env['APPDATA'], 'mpv'));
    } else {
        const xdg = env['XDG_CONFIG_HOME'] || p.join(home, '.config');
        dirs.push(p.join(xdg, 'mpv'), p.join(home, '.mpv'));
        if (platform !== 'darwin') dirs.push('/etc/mpv');
    }
    return dirs.map((dir) => p.join(dir, 'mpv.conf'));
}

/** An absolute player path, or the `mpv.exe` that `PATH` resolves to. */
function resolveWindowsPlayer(options: ExternalMpvHwdecOptions): string | null {
    const playerPath = options.playerPath ?? 'mpv';
    if (path.win32.isAbsolute(playerPath)) return playerPath;
    const exists = options.pathExists ?? existsSync;
    const name = /\.exe$/i.test(playerPath) ? playerPath : `${playerPath}.exe`;
    const env = options.env ?? process.env;
    const searchPath = env['PATH'] ?? env['Path'] ?? '';
    for (const dir of searchPath.split(';').filter(Boolean)) {
        const candidate = path.win32.join(dir, name);
        if (exists(candidate)) return candidate;
    }
    return null;
}
