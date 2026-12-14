const mockGetDatabase = jest.fn();
const mockBroadcast = jest.fn();
const mockResolveXtream = jest.fn();
const mockResolveStalker = jest.fn();

jest.mock('electron', () => ({
    app: {
        getPath: jest.fn(() => '/tmp'),
    },
}));
jest.mock('../database/connection', () => ({
    getDatabase: (...args: unknown[]) => mockGetDatabase(...args),
}));
jest.mock('../events/database/recording-broadcast', () => ({
    broadcastRecordingsUpdate: (...args: unknown[]) => mockBroadcast(...args),
}));
jest.mock('./dvr-xtream-resolver', () => ({
    resolveXtreamDvrStream: (...args: unknown[]) => mockResolveXtream(...args),
}));
jest.mock('./dvr-stalker-resolver', () => ({
    resolveStalkerDvrStream: (...args: unknown[]) => mockResolveStalker(...args),
}));

import { DVR_ERROR_CODES } from '@iptvnator/shared/interfaces';
import { DvrError } from './dvr-channel-key';
import { DvrSchedulerService } from './dvr-scheduler.service';
import type { DvrService } from './dvr.service';

describe('DvrSchedulerService', () => {
    let rows: Array<Record<string, unknown>>;
    let nextId: number;
    let scheduler: DvrSchedulerService;
    let mockDvr: {
        findActiveJobByChannel: jest.Mock;
        stopRecording: jest.Mock;
        startScheduledCapture: jest.Mock;
    };

    beforeEach(() => {
        jest.clearAllMocks();
        rows = [];
        nextId = 10;
        mockDvr = {
            findActiveJobByChannel: jest.fn().mockReturnValue(undefined),
            stopRecording: jest.fn().mockResolvedValue(undefined),
            startScheduledCapture: jest.fn().mockResolvedValue({
                id: 11,
                donePromise: new Promise(() => undefined),
            }),
        };
        scheduler = new DvrSchedulerService(mockDvr as unknown as DvrService);

        mockGetDatabase.mockResolvedValue({
            select: jest.fn(() => ({
                from: jest.fn(() => ({
                    where: jest.fn(async () =>
                        rows.filter((r) => r.status === 'scheduled' || r.status === 'recording')
                    ),
                })),
            })),
            insert: jest.fn(() => ({
                values: jest.fn(async (val: Record<string, unknown>) => {
                    nextId += 1;
                    rows.push({ id: nextId, ...val });
                    return { lastInsertRowid: nextId };
                }),
            })),
            update: jest.fn(() => ({
                set: jest.fn((patch: Record<string, unknown>) => ({
                    where: jest.fn(async () => {
                        const target = rows[0];
                        if (target) Object.assign(target, patch);
                        return { changes: target ? 1 : 0 };
                    }),
                })),
            })),
            delete: jest.fn(() => ({
                where: jest.fn(async () => {
                    const before = rows.length;
                    rows = rows.filter((r) => r.status !== 'scheduled');
                    return { changes: before - rows.length };
                }),
            })),
        });
    });

    afterEach(() => {
        scheduler.stop();
    });

    it('rejects invalid time ranges with DVR_SCHEDULE_INVALID_RANGE', async () => {
        const now = Date.now();
        const res = await scheduler.scheduleRecording({
            scheduledStart: new Date(now + 60_000).toISOString(),
            scheduledStop: new Date(now + 30_000).toISOString(),
            metadata: { channelName: 'Ch 1' },
            source: {
                sourceType: 'm3u',
                playlistId: 'pl-1',
                streamUrl: 'https://stream.example.test/1.ts',
            },
        });
        expect(res).toMatchObject({
            success: false,
            errorCode: DVR_ERROR_CODES.SCHEDULE_INVALID_RANGE,
        });
    });

    it('persists future Xtream schedule without streamUrl/Cookie/Authorization and blocks duplicates', async () => {
        const start = new Date(Date.now() + 120_000).toISOString();
        const stop = new Date(Date.now() + 240_000).toISOString();

        const first = await scheduler.scheduleRecording({
            scheduledStart: start,
            scheduledStop: stop,
            metadata: {
                channelName: 'News HD',
                playlistId: 'pl-xtream',
                sourceType: 'xtream',
                epgChannelId: 'news.hd',
            },
            source: {
                sourceType: 'xtream',
                playlistId: 'pl-xtream',
                xtreamId: 55,
                streamFormat: 'auto',
            },
            headers: {
                'User-Agent': 'PlayerUA/1.0',
                Cookie: 'secret=1',
                Authorization: 'Bearer tok',
            },
        });

        expect(first).toEqual({ success: true, id: 11 });
        expect(scheduler.scheduledCount()).toBe(1);
        expect(rows[0].streamUrl).toBeNull();
        expect(JSON.parse(rows[0].requestHeaders as string)).toEqual({
            'User-Agent': 'PlayerUA/1.0',
        });

        const dup = await scheduler.scheduleRecording({
            scheduledStart: start,
            scheduledStop: stop,
            metadata: {
                channelName: 'News HD',
                playlistId: 'pl-xtream',
                sourceType: 'xtream',
                epgChannelId: 'news.hd',
            },
            source: {
                sourceType: 'xtream',
                playlistId: 'pl-xtream',
                xtreamId: 55,
                streamFormat: 'auto',
            },
        });
        expect(dup).toEqual({
            success: false,
            id: 11,
            reason: 'already-scheduled',
        });
    });

    it('marks missed schedules failed with DVR_MISSED_SCHEDULE on tick', async () => {
        rows.push({
            id: 20,
            status: 'scheduled',
            channelName: 'Ch 1',
            scheduledStart: new Date(Date.now() - 120_000).toISOString(),
            scheduledStop: new Date(Date.now() - 10_000).toISOString(),
        });

        await scheduler.tick();

        expect(rows[0].status).toBe('failed');
        expect(rows[0].errorMessage).toBe(DVR_ERROR_CODES.MISSED_SCHEDULE);
        expect(mockBroadcast).toHaveBeenCalled();
    });

    it('hands off active manual DVR cleanly before launching due scheduled job on same channel', async () => {
        mockDvr.findActiveJobByChannel.mockReturnValue({ id: 5 });
        mockResolveXtream.mockResolvedValue({
            streamUrl: 'https://panel.example.test/live/u/p/55.m3u8',
            fallbackStreamUrl: 'https://panel.example.test/live/u/p/55.ts',
            headers: { 'User-Agent': 'UA' },
        });

        const start = new Date(Date.now() - 5_000).toISOString();
        const stop = new Date(Date.now() + 60_000).toISOString();
        const res = await scheduler.scheduleRecording({
            scheduledStart: start,
            scheduledStop: stop,
            metadata: {
                channelName: 'News HD',
                playlistId: 'pl-xtream',
                sourceType: 'xtream',
                epgChannelId: 'news.hd',
            },
            source: {
                sourceType: 'xtream',
                playlistId: 'pl-xtream',
                xtreamId: 55,
                streamFormat: 'auto',
            },
        });

        expect(res.success).toBe(true);
        expect(mockDvr.stopRecording).toHaveBeenCalledWith(5);
        expect(mockDvr.startScheduledCapture).toHaveBeenCalledTimes(1);
        expect(
            mockDvr.stopRecording.mock.invocationCallOrder[0]
        ).toBeLessThan(
            mockDvr.startScheduledCapture.mock.invocationCallOrder[0]
        );
    });

    it('marks scheduled row failed with DVR_PLAYLIST_NOT_FOUND when resolver rejects with missing playlist', async () => {
        mockResolveStalker.mockRejectedValue(
            new DvrError(DVR_ERROR_CODES.PLAYLIST_NOT_FOUND, 'missing')
        );
        rows.push({
            id: 30,
            status: 'scheduled',
            channelName: 'Stalker Ch',
            playlistId: 'deleted-pl',
            scheduledStart: new Date(Date.now() - 1_000).toISOString(),
            scheduledStop: new Date(Date.now() + 60_000).toISOString(),
            dvrSourceJson: JSON.stringify({
                sourceType: 'stalker',
                playlistId: 'deleted-pl',
                cmd: 'ffrt http://localhost/ch/1',
            }),
        });

        await scheduler.tick();

        expect(rows[0].status).toBe('failed');
        expect(rows[0].errorMessage).toBe(DVR_ERROR_CODES.PLAYLIST_NOT_FOUND);
        expect(mockDvr.startScheduledCapture).not.toHaveBeenCalled();
    });
});
