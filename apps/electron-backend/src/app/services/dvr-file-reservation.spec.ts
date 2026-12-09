jest.mock('electron', () => ({
    app: {
        getPath: jest.fn(),
    },
}));

import { DVR_ERROR_CODES } from '@iptvnator/shared/interfaces';
import { app } from 'electron';
import { existsSync } from 'node:fs';
import {
    chmod,
    mkdtemp,
    readFile,
    rm,
    symlink,
    writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, parse } from 'node:path';
import { DvrError } from './dvr-channel-key';
import {
    buildRecordingBaseName,
    reserveRecordingFile,
    resolveRecordingDirectory,
} from './dvr-file-reservation';

describe('dvr-file-reservation', () => {
    let tempRoot: string;
    let downloadsDir: string;

    beforeEach(async () => {
        tempRoot = await mkdtemp(join(tmpdir(), 'iptvnator-dvr-res-'));
        downloadsDir = join(tempRoot, 'downloads');
        (app.getPath as jest.Mock).mockReturnValue(downloadsDir);
    });

    afterEach(async () => {
        await rm(tempRoot, { recursive: true, force: true });
    });

    it('falls back to OS downloads only when directory is empty or whitespace', async () => {
        await expect(resolveRecordingDirectory('')).resolves.toBe(downloadsDir);
        await expect(resolveRecordingDirectory('   ')).resolves.toBe(
            downloadsDir
        );
        expect(existsSync(downloadsDir)).toBe(true);
    });

    it('rejects relative, null-byte, root, non-existent, and file paths without falling back', async () => {
        const fileTarget = join(tempRoot, 'not-a-dir.txt');
        await writeFile(fileTarget, 'x');
        const fsRoot = parse(tempRoot).root;

        for (const bad of [
            'relative/folder',
            join(tempRoot, 'bad\0path'),
            fsRoot,
            join(tempRoot, 'missing-folder'),
            fileTarget,
        ]) {
            await expect(resolveRecordingDirectory(bad)).rejects.toMatchObject({
                code: DVR_ERROR_CODES.INVALID_RECORDING_FOLDER,
            });
        }
    });

    it('rejects symlinked recording folders to prevent traversal escapes', async () => {
        const realTarget = join(tempRoot, 'real-target');
        const linkPath = join(tempRoot, 'link-dir');
        await mkdtemp(join(tempRoot, 'real-target-')).then(async (dir) => {
            await symlink(
                dir,
                linkPath,
                process.platform === 'win32' ? 'junction' : 'dir'
            );
        });
        void realTarget;

        await expect(resolveRecordingDirectory(linkPath)).rejects.toThrow(
            DvrError
        );
        await expect(resolveRecordingDirectory(linkPath)).rejects.toMatchObject(
            {
                code: DVR_ERROR_CODES.INVALID_RECORDING_FOLDER,
            }
        );
    });

    if (process.platform !== 'win32') {
        it('rejects unwritable non-empty directories', async () => {
            const readOnlyDir = join(tempRoot, 'readonly');
            await mkdtemp(join(tempRoot, 'ro-')).then(async (dir) => {
                await chmod(dir, 0o555);
                try {
                    await expect(
                        resolveRecordingDirectory(dir)
                    ).rejects.toMatchObject({
                        code: DVR_ERROR_CODES.INVALID_RECORDING_FOLDER,
                    });
                } finally {
                    await chmod(dir, 0o755);
                }
            });
            void readOnlyDir;
        });
    }

    it('formats sanitized filenames and reserves exclusively without overwriting', async () => {
        const customDir = await mkdtemp(join(tempRoot, 'custom-'));
        const fixedNow = new Date(2026, 7, 15, 21, 5, 9);

        expect(
            buildRecordingBaseName('News: One/HD', 'CON', fixedNow)
        ).toBe('News_ One_HD- _CON-20260815-210509');

        const first = await reserveRecordingFile({
            directory: customDir,
            channelName: 'News One',
            programTitle: 'Evening Show',
            ext: 'ts',
            now: fixedNow,
        });
        first.stream.write(Buffer.from('first'));
        await first.close();

        const second = await reserveRecordingFile({
            directory: customDir,
            channelName: 'News One',
            programTitle: 'Evening Show',
            ext: 'ts',
            now: fixedNow,
        });
        second.stream.write(Buffer.from('second'));
        await second.close();

        expect(first.targetPath).not.toBe(second.targetPath);
        expect(second.targetPath.endsWith('-2.ts')).toBe(true);
        await expect(readFile(first.targetPath, 'utf8')).resolves.toBe('first');
        await expect(readFile(second.targetPath, 'utf8')).resolves.toBe(
            'second'
        );
    });

    it('unlinks 0-byte reserved files via unlinkIfEmpty', async () => {
        const customDir = await mkdtemp(join(tempRoot, 'empty-'));
        const output = await reserveRecordingFile({
            directory: customDir,
            channelName: 'Channel',
            ext: 'mp4',
        });
        await output.close();
        expect(existsSync(output.targetPath)).toBe(true);

        await expect(output.unlinkIfEmpty()).resolves.toBe(true);
        expect(existsSync(output.targetPath)).toBe(false);
    });
});
