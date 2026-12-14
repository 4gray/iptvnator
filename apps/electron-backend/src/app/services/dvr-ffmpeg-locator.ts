import { DVR_ERROR_CODES } from '@iptvnator/shared/interfaces';
import { constants, type Stats } from 'node:fs';
import { access, stat } from 'node:fs/promises';
import path from 'node:path';
import { DvrError } from './dvr-channel-key';

export type StatFn = (targetPath: string) => Promise<Pick<Stats, 'isFile' | 'isDirectory'>>;
export type AccessFn = (targetPath: string, mode?: number) => Promise<void>;

export interface FfmpegLocatorOptions {
    customPath?: string | null;
    env?: NodeJS.ProcessEnv;
    platform?: NodeJS.Platform;
    resourcesPath?: string;
    statFn?: StatFn;
    accessFn?: AccessFn;
}

export function normalizeCustomFfmpegPath(
    value: string | null | undefined
): string | null {
    const trimmed = typeof value === 'string' ? value.trim() : '';
    return trimmed ? trimmed : null;
}

let configuredFfmpegPath = '';

export function setConfiguredFfmpegPath(value: string | null | undefined): void {
    configuredFfmpegPath = normalizeCustomFfmpegPath(value) ?? '';
}

export function getConfiguredFfmpegPath(): string {
    return configuredFfmpegPath;
}

function getExecutableName(platform: NodeJS.Platform): string {
    return platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg';
}

export function defaultFfmpegCandidatePaths(
    platform: NodeJS.Platform,
    env: NodeJS.ProcessEnv = process.env,
    resourcesPath?: string
): string[] {
    const exeName = getExecutableName(platform);
    const paths: string[] = [];

    if (resourcesPath) {
        paths.push(
            path.join(resourcesPath, exeName),
            path.join(resourcesPath, 'ffmpeg', exeName)
        );
    }

    if (platform === 'win32') {
        const localAppData = env['LOCALAPPDATA']?.trim();
        const programData = env['ProgramData']?.trim() || 'C:\\ProgramData';
        const userProfile = env['USERPROFILE']?.trim();
        paths.push(
            'C:\\ffmpeg\\bin\\ffmpeg.exe',
            'C:\\Program Files\\ffmpeg\\bin\\ffmpeg.exe',
            'C:\\Program Files (x86)\\ffmpeg\\bin\\ffmpeg.exe',
            path.win32.join(programData, 'chocolatey', 'bin', 'ffmpeg.exe')
        );
        if (localAppData) {
            paths.push(
                path.win32.join(localAppData, 'Microsoft', 'WinGet', 'Links', 'ffmpeg.exe')
            );
        }
        if (userProfile) {
            paths.push(
                path.win32.join(userProfile, 'scoop', 'shims', 'ffmpeg.exe')
            );
        }
        return paths;
    }

    if (platform === 'darwin') {
        paths.push(
            '/opt/homebrew/bin/ffmpeg',
            '/usr/local/bin/ffmpeg',
            '/usr/bin/ffmpeg'
        );
        return paths;
    }

    paths.push('/usr/bin/ffmpeg', '/usr/local/bin/ffmpeg', '/snap/bin/ffmpeg');
    return paths;
}

async function resolveCandidateFile(
    candidate: string,
    platform: NodeJS.Platform,
    statFn: StatFn,
    accessFn: AccessFn
): Promise<string | null> {
    if (!candidate || candidate.includes('\0')) return null;
    const p = platform === 'win32' ? path.win32 : path.posix;
    const exeName = getExecutableName(platform);
    const tryFile = async (target: string): Promise<string | null> => {
        try {
            const info = await statFn(target);
            if (!info.isFile()) return null;
            if (platform !== 'win32') {
                await accessFn(target, constants.X_OK);
            }
            return target;
        } catch {
            return null;
        }
    };

    try {
        const info = await statFn(candidate);
        if (info.isDirectory()) {
            return await tryFile(p.join(candidate, exeName));
        }
        if (!info.isFile()) return null;
        if (platform !== 'win32') {
            await accessFn(candidate, constants.X_OK);
        }
        return candidate;
    } catch {
        if (platform === 'win32' && !/\.exe$/i.test(candidate)) {
            return await tryFile(`${candidate}.exe`);
        }
        return null;
    }
}

function throwFfmpegRequired(message: string): never {
    throw new DvrError(DVR_ERROR_CODES.FFMPEG_REQUIRED, message);
}

/**
 * Resolves the local `ffmpeg` binary without invoking a shell or blocking IPC.
 */
export async function resolveFfmpegExecutable(
    options: FfmpegLocatorOptions = {}
): Promise<string> {
    const platform = options.platform ?? process.platform;
    const env = options.env ?? process.env;
    const statFn = options.statFn ?? stat;
    const accessFn = options.accessFn ?? access;
    const pathImpl = platform === 'win32' ? path.win32 : path.posix;
    const exeName = getExecutableName(platform);

    const resolveExplicit = async (
        configured: string,
        label: string
    ): Promise<string> => {
        if (configured.includes('\0')) {
            throwFfmpegRequired(`${label} path is invalid`);
        }
        if (pathImpl.isAbsolute(configured) || /[\\/]/.test(configured)) {
            const resolved = await resolveCandidateFile(
                configured,
                platform,
                statFn,
                accessFn
            );
            if (!resolved) {
                throwFfmpegRequired(`${label} executable was not found`);
            }
            return resolved;
        }
        for (const dir of (env['PATH'] ?? '').split(platform === 'win32' ? ';' : ':')) {
            const cleanDir = dir.trim().replace(/^"|"$/g, '');
            if (!cleanDir) continue;
            const candidate = await resolveCandidateFile(
                pathImpl.join(cleanDir, configured),
                platform,
                statFn,
                accessFn
            );
            if (candidate) return candidate;
        }
        throwFfmpegRequired(`${label} executable was not found on PATH`);
    };

    const customPath =
        normalizeCustomFfmpegPath(options.customPath) ??
        normalizeCustomFfmpegPath(configuredFfmpegPath);
    if (customPath) {
        return await resolveExplicit(customPath, 'Configured FFmpeg');
    }

    const envPath = normalizeCustomFfmpegPath(env['IPTVNATOR_FFMPEG_PATH']);
    if (envPath) {
        return await resolveExplicit(envPath, 'IPTVNATOR_FFMPEG_PATH');
    }

    for (const dir of (env['PATH'] ?? '').split(platform === 'win32' ? ';' : ':')) {
        const cleanDir = dir.trim().replace(/^"|"$/g, '');
        if (!cleanDir) continue;
        const candidate = await resolveCandidateFile(
            pathImpl.join(cleanDir, exeName),
            platform,
            statFn,
            accessFn
        );
        if (candidate) return candidate;
    }

    const resourcesPath =
        options.resourcesPath ??
        (typeof process.resourcesPath === 'string' ? process.resourcesPath : undefined);
    for (const candidatePath of defaultFfmpegCandidatePaths(
        platform,
        env,
        resourcesPath
    )) {
        const candidate = await resolveCandidateFile(
            candidatePath,
            platform,
            statFn,
            accessFn
        );
        if (candidate) return candidate;
    }

    throwFfmpegRequired('FFmpeg is required for this stream format but was not found');
}
