import { readFileSync } from 'fs';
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
    readFile?: (filePath: string) => string;
}

/**
 * mpv decodes in software unless `hwdec` is set, which costs 100–330 mW of CPU
 * per stream. The user's own choice wins: a `hwdec` in the custom arguments
 * or in `mpv.conf` keeps IPTVnator from adding one, because the command line
 * would override the config file.
 */
export function externalMpvHwdecArguments(
    customArguments: ExternalPlayerArgumentsInput,
    options: ExternalMpvHwdecOptions = {}
): string[] {
    const env = options.env ?? process.env;
    if (env[DISABLE_EXTERNAL_MPV_HWDEC_ENV] === '1') return [];
    if (argumentsSetHwdec(parseExternalPlayerArguments(customArguments))) {
        return [];
    }
    return mpvConfigSetsHwdec(options) ? [] : [EXTERNAL_MPV_HWDEC_ARGUMENT];
}

function argumentsSetHwdec(args: string[]): boolean {
    return args.some(
        (argument) =>
            argument === '--hwdec' ||
            argument === '--no-hwdec' ||
            argument.startsWith('--hwdec=')
    );
}

// shortcut: any `hwdec=` line counts, even inside a profile, while an
// `include`d file or a config under mpv's install prefix is not read; parse
// those only if a user reports a wrong default.
function mpvConfigSetsHwdec(options: ExternalMpvHwdecOptions): boolean {
    const readFile =
        options.readFile ?? ((filePath) => readFileSync(filePath, 'utf8'));
    return mpvConfigFiles(options).some((filePath) => {
        try {
            return /^\s*hwdec\s*=/m.test(readFile(filePath));
        } catch {
            return false;
        }
    });
}

/** The locations mpv reads `mpv.conf` from, per its manual (FILES). */
export function mpvConfigFiles(
    options: ExternalMpvHwdecOptions = {}
): string[] {
    const env = options.env ?? process.env;
    const platform = options.platform ?? process.platform;
    const home = options.homeDir ?? os.homedir();
    const dirs: string[] = [];
    if (env['MPV_HOME']) dirs.push(env['MPV_HOME']);
    if (platform === 'win32') {
        if (options.playerPath && path.isAbsolute(options.playerPath)) {
            dirs.push(
                path.join(path.dirname(options.playerPath), 'portable_config')
            );
        }
        if (env['APPDATA']) dirs.push(path.join(env['APPDATA'], 'mpv'));
    } else {
        const xdg = env['XDG_CONFIG_HOME'] || path.join(home, '.config');
        dirs.push(path.join(xdg, 'mpv'), path.join(home, '.mpv'));
        if (platform !== 'darwin') dirs.push('/etc/mpv');
    }
    return dirs.map((dir) => path.join(dir, 'mpv.conf'));
}
