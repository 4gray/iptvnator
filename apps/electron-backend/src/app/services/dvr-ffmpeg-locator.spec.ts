import { DVR_ERROR_CODES } from '@iptvnator/shared/interfaces';
import path from 'node:path';
import {
    defaultFfmpegCandidatePaths,
    normalizeCustomFfmpegPath,
    resolveFfmpegExecutable,
    setConfiguredFfmpegPath,
    type StatFn,
} from './dvr-ffmpeg-locator';

function makeStat(files: Set<string>, dirs = new Set<string>()): StatFn {
    return async (targetPath: string) => {
        if (dirs.has(targetPath)) {
            return { isFile: () => false, isDirectory: () => true };
        }
        if (files.has(targetPath)) {
            return { isFile: () => true, isDirectory: () => false };
        }
        const err = new Error(`ENOENT: ${targetPath}`) as NodeJS.ErrnoException;
        err.code = 'ENOENT';
        throw err;
    };
}

describe('dvr-ffmpeg-locator', () => {
    afterEach(() => {
        setConfiguredFfmpegPath('');
    });

    it('normalizes empty or whitespace paths to null', () => {
        expect(normalizeCustomFfmpegPath(undefined)).toBeNull();
        expect(normalizeCustomFfmpegPath('   ')).toBeNull();
        expect(normalizeCustomFfmpegPath('  C:\\ffmpeg\\bin\\ffmpeg.exe  ')).toBe(
            'C:\\ffmpeg\\bin\\ffmpeg.exe'
        );
    });

    it('resolves explicit customPath file or directory containing ffmpeg', async () => {
        const winDir = 'C:\\Tools\\ffmpeg\\bin';
        const winExe = path.win32.join(winDir, 'ffmpeg.exe');
        const files = new Set([winExe]);
        const dirs = new Set([winDir]);

        await expect(
            resolveFfmpegExecutable({
                customPath: winExe,
                platform: 'win32',
                env: {},
                statFn: makeStat(files, dirs),
            })
        ).resolves.toBe(winExe);

        await expect(
            resolveFfmpegExecutable({
                customPath: winDir,
                platform: 'win32',
                env: {},
                statFn: makeStat(files, dirs),
            })
        ).resolves.toBe(winExe);
    });

    it('throws DVR_FFMPEG_REQUIRED when explicit customPath is invalid or missing', async () => {
        await expect(
            resolveFfmpegExecutable({
                customPath: 'C:\\missing\\ffmpeg.exe',
                platform: 'win32',
                env: {},
                statFn: makeStat(new Set()),
            })
        ).rejects.toMatchObject({
            code: DVR_ERROR_CODES.FFMPEG_REQUIRED,
        });
    });

    it('resolves configured path, IPTVNATOR_FFMPEG_PATH, PATH entries, and default OS locations', async () => {
        setConfiguredFfmpegPath('/custom/bin/ffmpeg');
        await expect(
            resolveFfmpegExecutable({
                platform: 'linux',
                env: {},
                statFn: makeStat(new Set(['/custom/bin/ffmpeg'])),
                accessFn: async () => undefined,
            })
        ).resolves.toBe('/custom/bin/ffmpeg');
        setConfiguredFfmpegPath('');

        await expect(
            resolveFfmpegExecutable({
                platform: 'linux',
                env: { IPTVNATOR_FFMPEG_PATH: '/env/bin/ffmpeg' },
                statFn: makeStat(new Set(['/env/bin/ffmpeg'])),
                accessFn: async () => undefined,
            })
        ).resolves.toBe('/env/bin/ffmpeg');

        await expect(
            resolveFfmpegExecutable({
                platform: 'win32',
                env: { PATH: 'C:\\Windows;"D:\\Media\\bin"' },
                statFn: makeStat(new Set(['D:\\Media\\bin\\ffmpeg.exe'])),
            })
        ).resolves.toBe('D:\\Media\\bin\\ffmpeg.exe');

        const winDefaults = defaultFfmpegCandidatePaths('win32', {
            LOCALAPPDATA: 'C:\\Users\\Test\\AppData\\Local',
            ProgramData: 'C:\\ProgramData',
            USERPROFILE: 'C:\\Users\\Test',
        });
        expect(winDefaults).toContain('C:\\ffmpeg\\bin\\ffmpeg.exe');
        expect(winDefaults).toContain(
            'C:\\Users\\Test\\AppData\\Local\\Microsoft\\WinGet\\Links\\ffmpeg.exe'
        );

        await expect(
            resolveFfmpegExecutable({
                platform: 'darwin',
                env: {},
                statFn: makeStat(new Set(['/opt/homebrew/bin/ffmpeg'])),
                accessFn: async () => undefined,
            })
        ).resolves.toBe('/opt/homebrew/bin/ffmpeg');
    });

    it('throws DVR_FFMPEG_REQUIRED when no candidate executable exists', async () => {
        await expect(
            resolveFfmpegExecutable({
                platform: 'linux',
                env: { PATH: '/usr/local/bin:/usr/bin' },
                statFn: makeStat(new Set()),
            })
        ).rejects.toMatchObject({
            code: DVR_ERROR_CODES.FFMPEG_REQUIRED,
        });
    });
});
