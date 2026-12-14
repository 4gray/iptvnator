const mockGetDatabase = jest.fn();
const mockBroadcast = jest.fn();
const mockCaptureDvrStream = jest.fn();

jest.mock('electron', () => ({
    app: {
        getPath: jest.fn(),
    },
}));
jest.mock('../database/connection', () => ({
    getDatabase: (...args: unknown[]) => mockGetDatabase(...args),
}));
jest.mock('../events/database/recording-broadcast', () => ({
    broadcastRecordingsUpdate: (...args: unknown[]) => mockBroadcast(...args),
}));
jest.mock('./dvr-stream-capture', () => ({
    captureDvrStream: (...args: unknown[]) => mockCaptureDvrStream(...args),
}));

import { DVR_ERROR_CODES } from '@iptvnator/shared/interfaces';
import { app } from 'electron';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DvrStreamCaptureOptions } from './dvr-stream-capture';
import { DvrService } from './dvr.service';

describe('DvrService', () => {
    let tempDir: string;
    let service: DvrService;
    let insertedRows: Array<Record<string, unknown>>;
    let updatedRows: Array<{ patch: Record<string, unknown> }>;
    let nextRowId: number;

    beforeEach(async () => {
        jest.clearAllMocks();
        tempDir = await mkdtemp(join(tmpdir(), 'iptvnator-dvr-svc-'));
        (app.getPath as jest.Mock).mockReturnValue(tempDir);
        service = new DvrService();
        insertedRows = [];
        updatedRows = [];
        nextRowId = 100;

        mockGetDatabase.mockResolvedValue({
            insert: jest.fn(() => ({
                values: jest.fn(async (row: Record<string, unknown>) => {
                    nextRowId += 1;
                    insertedRows.push({ id: nextRowId, ...row });
                    return { lastInsertRowid: nextRowId };
                }),
            })),
            update: jest.fn(() => ({
                set: jest.fn((patch: Record<string, unknown>) => ({
                    where: jest.fn(async () => {
                        updatedRows.push({ patch });
                    }),
                })),
            })),
        });
    });

    afterEach(async () => {
        await service.shutdown();
        await rm(tempDir, { recursive: true, force: true });
    });

    it('awaits SQLite INSERT before resolving startManualRecording and strips secrets from SQLite', async () => {
        let releaseInsert!: () => void;
        const insertGate = new Promise<void>((r) => {
            releaseInsert = r;
        });

        mockGetDatabase.mockResolvedValue({
            insert: jest.fn(() => ({
                values: jest.fn(async (row: Record<string, unknown>) => {
                    await insertGate;
                    nextRowId += 1;
                    insertedRows.push({ id: nextRowId, ...row });
                    return { lastInsertRowid: nextRowId };
                }),
            })),
            update: jest.fn(() => ({
                set: jest.fn((patch: Record<string, unknown>) => ({
                    where: jest.fn(async () => {
                        updatedRows.push({ patch });
                    }),
                })),
            })),
        });

        mockCaptureDvrStream.mockImplementation(
            async (opts: DvrStreamCaptureOptions) => {
                const reserved = await opts.reserveOutput('ts');
                await new Promise<void>((resolve) => {
                    if (opts.signal.aborted) {
                        resolve();
                        return;
                    }
                    opts.signal.addEventListener('abort', () => resolve(), {
                        once: true,
                    });
                });
                await reserved.close();
                return {
                    status: 'completed',
                    filePath: reserved.targetPath,
                    bytesWritten: 0,
                };
            }
        );

        let resolved = false;
        const startPromise = service
            .startManualRecording({
                streamUrl: 'https://panel.example.test/live/u/p/1.ts',
                title: 'Channel 1',
                directory: tempDir,
                headers: {
                    'User-Agent': 'MyAgent/1.0',
                    Origin: 'https://origin.example.test',
                    Referer: 'https://ref.example.test',
                    Cookie: 'secret=1',
                    Authorization: 'Bearer secret-tok',
                },
                metadata: {
                    channelName: 'Channel 1',
                    playlistId: 'pl-1',
                    sourceType: 'xtream',
                },
            })
            .then((res) => {
                resolved = true;
                return res;
            });

        await new Promise((r) => setTimeout(r, 25));
        expect(resolved).toBe(false);

        releaseInsert();
        const result = await startPromise;
        expect(result.success).toBe(true);
        expect(result.id).toBe(101);
        expect(insertedRows[0].streamUrl).toBeNull();
        expect(
            JSON.parse(insertedRows[0].requestHeaders as string)
        ).toEqual({
            'User-Agent': 'MyAgent/1.0',
            Origin: 'https://origin.example.test',
            Referer: 'https://ref.example.test',
        });
        expect(mockCaptureDvrStream.mock.calls[0][0].headers).toEqual(
            expect.objectContaining({
                Cookie: 'secret=1',
                Authorization: 'Bearer secret-tok',
            })
        );
    });

    it('runs multiple distinct channels concurrently and toggles off duplicate same-channel start', async () => {
        mockCaptureDvrStream.mockImplementation(
            async (opts: DvrStreamCaptureOptions) => {
                const reserved = await opts.reserveOutput('ts');
                await writeFile(reserved.targetPath, Buffer.alloc(1024, 0x47));
                await new Promise<void>((resolve) => {
                    if (opts.signal.aborted) {
                        resolve();
                        return;
                    }
                    opts.signal.addEventListener('abort', () => resolve(), {
                        once: true,
                    });
                });
                await reserved.close();
                return {
                    status: 'completed',
                    filePath: reserved.targetPath,
                    bytesWritten: 1024,
                };
            }
        );

        const ch1 = await service.startManualRecording({
            streamUrl: 'https://m3u.example.test/ch1.ts',
            title: 'Channel 1',
            directory: tempDir,
            metadata: {
                channelName: 'Channel 1',
                playlistId: 'pl-m3u',
                sourceType: 'm3u',
                sourceItemKey: 'm3u:ch1',
            },
        });
        const ch2 = await service.startManualRecording({
            streamUrl: 'https://m3u.example.test/ch2.ts',
            title: 'Channel 2',
            directory: tempDir,
            metadata: {
                channelName: 'Channel 2',
                playlistId: 'pl-m3u',
                sourceType: 'm3u',
                sourceItemKey: 'm3u:ch2',
            },
        });

        expect(ch1.success).toBe(true);
        expect(ch2.success).toBe(true);
        expect(service.activeCount()).toBe(2);
        expect(insertedRows[0].streamUrl).toBe('https://m3u.example.test/ch1.ts');

        // Clicking record again on Channel 1 stops it cleanly instead of starting a duplicate
        const toggleStop = await service.startManualRecording({
            streamUrl: 'https://m3u.example.test/ch1.ts',
            title: 'Channel 1',
            directory: tempDir,
            metadata: {
                channelName: 'Channel 1',
                playlistId: 'pl-m3u',
                sourceType: 'm3u',
                sourceItemKey: 'm3u:ch1',
            },
        });
        expect(toggleStop).toEqual({
            success: true,
            id: ch1.id,
            filePath: ch1.filePath,
        });
        expect(service.activeCount()).toBe(1);
        expect(updatedRows[0].patch).toEqual(
            expect.objectContaining({
                status: 'completed',
                fileSizeBytes: 1024,
            })
        );
    });

    it('marks active recordings interrupted on clean shutdown', async () => {
        mockCaptureDvrStream.mockImplementation(
            async (opts: DvrStreamCaptureOptions) => {
                const reserved = await opts.reserveOutput('ts');
                await writeFile(reserved.targetPath, Buffer.alloc(512, 0x47));
                await new Promise<void>((resolve) => {
                    if (opts.signal.aborted) {
                        resolve();
                        return;
                    }
                    opts.signal.addEventListener('abort', () => resolve(), {
                        once: true,
                    });
                });
                await reserved.close();
                return {
                    status: 'completed',
                    filePath: reserved.targetPath,
                    bytesWritten: 512,
                };
            }
        );

        await service.startManualRecording({
            streamUrl: 'https://m3u.example.test/ch1.ts',
            title: 'Channel 1',
            directory: tempDir,
            metadata: { channelName: 'Channel 1', sourceType: 'm3u' },
        });
        await service.shutdown();

        expect(service.activeCount()).toBe(0);
        expect(updatedRows[0].patch).toEqual(
            expect.objectContaining({
                status: 'interrupted',
                fileSizeBytes: 512,
            })
        );
    });

    it('returns DVR_INVALID_RECORDING_FOLDER for invalid non-empty directory without fallback', async () => {
        const res = await service.startManualRecording({
            streamUrl: 'https://m3u.example.test/ch1.ts',
            title: 'Channel 1',
            directory: join(tempDir, 'does-not-exist'),
        });

        expect(res.success).toBe(false);
        expect(res.errorCode).toBe(DVR_ERROR_CODES.INVALID_RECORDING_FOLDER);
        expect(mockCaptureDvrStream).not.toHaveBeenCalled();
    });

    it('rejects unsupported DRM streams upfront without capturing or inserting a row', async () => {
        const res = await service.startManualRecording({
            streamUrl: 'https://cdn.example.test/ch1.mpd',
            title: 'DRM Channel',
            directory: tempDir,
            drm: {
                licenseType: 'com.widevine.alpha',
                supported: false,
            },
        });

        expect(res.success).toBe(false);
        expect(res.errorCode).toBe(DVR_ERROR_CODES.DRM_NOT_SUPPORTED);
        expect(mockCaptureDvrStream).not.toHaveBeenCalled();
        expect(insertedRows).toHaveLength(0);
    });

    it('forwards ffmpegPath and supported ClearKey drm into captureDvrStream', async () => {
        mockCaptureDvrStream.mockResolvedValue({
            status: 'failed',
            filePath: null,
            bytesWritten: 0,
            errorCode: DVR_ERROR_CODES.FFMPEG_REQUIRED,
            errorMessage: DVR_ERROR_CODES.FFMPEG_REQUIRED,
        });

        const clearKeyDrm = {
            licenseType: 'clearkey',
            supported: true,
            clearKeys: { kid1: '00112233445566778899aabbccddeeff' },
        };
        const res = await service.startManualRecording({
            streamUrl: 'https://cdn.example.test/ch1.mpd',
            title: 'ClearKey DASH',
            directory: tempDir,
            ffmpegPath: 'C:\\ffmpeg\\bin\\ffmpeg.exe',
            drm: clearKeyDrm,
        });

        expect(mockCaptureDvrStream).toHaveBeenCalledWith(
            expect.objectContaining({
                ffmpegPath: 'C:\\ffmpeg\\bin\\ffmpeg.exe',
                drm: clearKeyDrm,
            })
        );
        expect(res.success).toBe(false);
        expect(res.errorCode).toBe(DVR_ERROR_CODES.FFMPEG_REQUIRED);
    });
});
