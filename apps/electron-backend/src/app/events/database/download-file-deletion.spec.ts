import {
    existsSync,
    mkdtempSync,
    rmSync,
    symlinkSync,
    writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const mockRows: unknown[][] = [];
const mockRemove = jest.fn();
const mockCommitting = jest.fn();
const mockRuntime = jest.fn();

jest.mock('../../database/connection', () => ({
    getDatabase: async () => ({
        select: () => ({
            from: () => ({
                where: () => ({ limit: async () => mockRows.shift() ?? [] }),
            }),
        }),
    }),
}));
jest.mock('../../database/schema', () => ({
    downloads: {
        id: 'id',
        filePath: 'filePath',
        contentType: 'c',
        status: 's',
    },
}));
jest.mock('./download-removal-requests', () => ({
    removeDownloadRequest: (id: number) => mockRemove(id),
}));
jest.mock('./download-runtime', () => ({
    isDownloadCommitting: (id: number) => mockCommitting(id),
    hasRuntimeDownload: (id: number) => mockRuntime(id),
}));

import { deleteDownloadWithFileRequest } from './download-file-deletion';

describe('deleteDownloadWithFileRequest', () => {
    let root: string;
    const row = (extra: Record<string, unknown> = {}) =>
        mockRows.push([
            {
                filePath: join(root, 'movie.mp4'),
                contentType: 'vod',
                status: 'completed',
                ...extra,
            },
        ]);

    beforeEach(() => {
        root = mkdtempSync(join(tmpdir(), 'download-delete-'));
        writeFileSync(join(root, 'movie.mp4'), 'synthetic');
        mockRows.length = 0;
        mockRemove.mockReset().mockResolvedValue({ success: true });
        mockCommitting.mockReset().mockReturnValue(false);
        mockRuntime.mockReset().mockReturnValue(false);
    });

    afterEach(() => rmSync(root, { recursive: true, force: true }));

    it('deletes the file, then the download row', async () => {
        row();
        await expect(deleteDownloadWithFileRequest(7)).resolves.toEqual({
            success: true,
        });
        expect(existsSync(join(root, 'movie.mp4'))).toBe(false);
        expect(mockRemove).toHaveBeenCalledWith(7);
    });

    it('still removes the row when the file is already gone', async () => {
        row({ filePath: join(root, 'gone.mp4') });
        await expect(deleteDownloadWithFileRequest(7)).resolves.toEqual({
            success: true,
        });
        expect(mockRemove).toHaveBeenCalledWith(7);
    });

    it.each([
        ['an unfinished download', { status: 'downloading' }],
        ['an archive recording', { contentType: 'catchup' }],
    ])('refuses %s and keeps its file', async (_name, extra) => {
        row(extra);
        await expect(deleteDownloadWithFileRequest(7)).resolves.toMatchObject({
            success: false,
        });
        expect(existsSync(join(root, 'movie.mp4'))).toBe(true);
        expect(mockRemove).not.toHaveBeenCalled();
    });

    it('refuses a download the runtime still owns', async () => {
        mockRuntime.mockReturnValue(true);
        row();
        await expect(deleteDownloadWithFileRequest(7)).resolves.toMatchObject({
            success: false,
        });
        expect(existsSync(join(root, 'movie.mp4'))).toBe(true);
    });

    it('never follows or removes a link planted at the path', async () => {
        const target = join(root, 'elsewhere.mp4');
        writeFileSync(target, 'keep');
        const link = join(root, 'link.mp4');
        symlinkSync(target, link);
        row({ filePath: link });
        jest.spyOn(console, 'error').mockImplementation();

        await expect(deleteDownloadWithFileRequest(7)).resolves.toMatchObject({
            success: false,
        });
        expect(existsSync(target)).toBe(true);
        expect(existsSync(link)).toBe(true);
        expect(mockRemove).not.toHaveBeenCalled();
    });

    it('answers success for a row that no longer exists', async () => {
        await expect(deleteDownloadWithFileRequest(7)).resolves.toEqual({
            success: true,
        });
        expect(mockRemove).not.toHaveBeenCalled();
    });
});
