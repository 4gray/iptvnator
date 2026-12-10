import { signal } from '@angular/core';
import type { XtreamPlaylistData } from '@iptvnator/portal/xtream/data-access';
import type {
    RecordingItem,
    RecordingsService,
} from '@iptvnator/services';
import type { NotificationService } from '@iptvnator/services/notifications';
import {
    DVR_ERROR_CODES,
    type DvrScheduleRecordingResult,
    type EpgItem,
    type EpgProgram,
} from '@iptvnator/shared/interfaces';
import type { EpgGuideChannel } from '@iptvnator/ui/epg';
import {
    activateXtreamDvrAction,
    buildXtreamAllowlistedDvrHeaders,
    buildXtreamDvrContext,
    buildXtreamRecordingMetadata,
    buildXtreamSchedulePayload,
    createXtreamGuideDvr,
    resolveXtreamDvrStreamFormat,
    scheduleXtreamDvrRecording,
} from './live-dvr-actions.util';
import type { XtreamLiveChannelItem } from './xtream-live-channel-navigation.service';

const syntheticPlaylist: XtreamPlaylistData = {
    id: 'xtream-pl-1',
    name: 'Synthetic Xtream',
    title: 'Synthetic Xtream Title',
    type: 'xtream',
    serverUrl: 'https://portal.example.com',
    username: 'demo',
    password: 'secret',
    userAgent: '  CustomAgent/1.0  ',
    origin: 'https://origin.example.com',
    referrer: 'https://ref.example.com/live',
    allowedOutputFormats: ['m3u8', 'ts'],
};

const syntheticChannel: XtreamLiveChannelItem = {
    id: 11,
    xtream_id: 501,
    category_id: '7',
    title: 'Synthetic News',
    name: 'Synthetic News Fallback',
    poster_url: 'https://cdn.example.com/logo.png',
};

function createProgram(startMs: number, stopMs: number): EpgProgram {
    return {
        channel: 'news.example',
        title: 'Synthetic Evening Bulletin',
        desc: 'Top stories',
        category: 'News',
        start: new Date(startMs).toISOString(),
        stop: new Date(stopMs).toISOString(),
        startTimestamp: Math.floor(startMs / 1000),
        stopTimestamp: Math.floor(stopMs / 1000),
    };
}

function createRecordingRow(
    overrides: Partial<RecordingItem>
): RecordingItem {
    return {
        id: 77,
        sessionId: 'dvr-77',
        status: 'scheduled',
        filePath: '',
        channelName: 'Synthetic News',
        playlistId: 'xtream-pl-1',
        sourceType: 'xtream',
        epgChannelId: 'xtream:xtream-pl-1:501',
        recorderKind: 'dvr-scheduled',
        fileAvailability: 'unknown',
        startedAt: '2026-12-09T18:00:00.000Z',
        createdAt: '2026-12-09T17:00:00.000Z',
        updatedAt: '2026-12-09T17:00:00.000Z',
        ...overrides,
    };
}

function createServiceMocks(options?: {
    supportsDvr?: boolean;
    scheduleResult?: DvrScheduleRecordingResult;
    recordings?: RecordingItem[];
}) {
    const recordingsSignal = signal<RecordingItem[]>(
        options?.recordings ?? []
    );
    const recordings = {
        supportsDvr: signal(options?.supportsDvr ?? true),
        recordings: recordingsSignal,
        scheduledRecordings: () =>
            recordingsSignal().filter((row) => row.status === 'scheduled'),
        activeRecordings: () =>
            recordingsSignal().filter((row) => row.status === 'recording'),
        scheduleDvrRecording: jest.fn(
            async () =>
                options?.scheduleResult ?? {
                    success: true,
                    id: 91,
                }
        ),
        stopRecording: jest.fn(async () => ({ success: true })),
    } as unknown as RecordingsService & {
        scheduleDvrRecording: jest.Mock;
        stopRecording: jest.Mock;
    };

    const notifications = {
        success: jest.fn(),
        info: jest.fn(),
        error: jest.fn(),
    } as unknown as NotificationService & {
        success: jest.Mock;
        info: jest.Mock;
        error: jest.Mock;
    };

    return { recordings, recordingsSignal, notifications };
}

describe('live-dvr-actions.util', () => {
    beforeEach(() => {
        jest.useFakeTimers({
            now: Date.parse('2026-12-09T17:00:00.000Z'),
        });
    });

    afterEach(() => {
        jest.useRealTimers();
    });

    it('keeps EpgDvrContext consistent with manual recordingMetadata', () => {
        const currentItem: EpgItem = {
            id: 'epg-1',
            epg_id: 'news.example',
            title: 'Current Show',
            description: 'Live update',
            lang: 'en',
            start: '2026-12-09T16:30:00.000Z',
            stop: '2026-12-09T17:30:00.000Z',
            end: '2026-12-09T17:30:00.000Z',
            channel_id: 'news.example',
            start_timestamp: String(
                Math.floor(Date.parse('2026-12-09T16:30:00.000Z') / 1000)
            ),
            stop_timestamp: String(
                Math.floor(Date.parse('2026-12-09T17:30:00.000Z') / 1000)
            ),
        };
        const metadata = buildXtreamRecordingMetadata(
            syntheticPlaylist,
            syntheticChannel,
            currentItem
        );
        const context = buildXtreamDvrContext(
            syntheticPlaylist,
            syntheticChannel
        );

        expect(context).toEqual({
            playlistId: metadata.playlistId,
            epgChannelId: metadata.epgChannelId,
            sourceItemKey: metadata.sourceItemKey,
            channelName: metadata.channelName,
        });
        expect(context).toEqual({
            playlistId: 'xtream-pl-1',
            epgChannelId: 'xtream:xtream-pl-1:501',
            sourceItemKey: undefined,
            channelName: 'Synthetic News',
        });
    });

    it('resolves Xtream streamFormat against playlist allowedOutputFormats', () => {
        expect(resolveXtreamDvrStreamFormat('auto', ['m3u8', 'ts'])).toBe(
            'auto'
        );
        expect(resolveXtreamDvrStreamFormat('auto', ['ts'])).toBe('ts');
        expect(resolveXtreamDvrStreamFormat('auto', ['m3u8'])).toBe('m3u8');
        expect(resolveXtreamDvrStreamFormat('ts', ['m3u8', 'ts'])).toBe('ts');
        expect(resolveXtreamDvrStreamFormat('m3u8', ['ts'])).toBe('ts');
        expect(resolveXtreamDvrStreamFormat(undefined, undefined)).toBe('auto');
    });

    it('extracts only allowlisted non-secret headers when present', () => {
        expect(buildXtreamAllowlistedDvrHeaders(syntheticPlaylist)).toEqual({
            'User-Agent': 'CustomAgent/1.0',
            Origin: 'https://origin.example.com',
            Referer: 'https://ref.example.com/live',
        });
        expect(
            buildXtreamAllowlistedDvrHeaders({
                userAgent: '   ',
                origin: '',
                referrer: undefined,
            })
        ).toBeUndefined();
    });

    it('builds a schedule payload with offset-adjusted UTC boundaries and Xtream source', () => {
        const startMs = Date.parse('2026-12-09T18:00:00.000Z');
        const stopMs = Date.parse('2026-12-09T19:00:00.000Z');
        const program = createProgram(startMs, stopMs);

        const payload = buildXtreamSchedulePayload(
            syntheticPlaylist,
            syntheticChannel,
            program,
            {
                directory: '/recordings/xtream',
                offsetMinutes: -60,
                streamFormat: 'auto',
            }
        );

        expect(payload).toEqual({
            scheduledStart: '2026-12-09T17:00:00.000Z',
            scheduledStop: '2026-12-09T18:00:00.000Z',
            directory: '/recordings/xtream',
            metadata: {
                channelName: 'Synthetic News',
                channelLogoUrl: 'https://cdn.example.com/logo.png',
                playlistId: 'xtream-pl-1',
                playlistName: 'Synthetic Xtream',
                sourceType: 'xtream',
                epgChannelId: 'xtream:xtream-pl-1:501',
                currentProgram: {
                    title: 'Synthetic Evening Bulletin',
                    description: 'Top stories',
                    start: program.start,
                    stop: program.stop,
                },
            },
            source: {
                sourceType: 'xtream',
                playlistId: 'xtream-pl-1',
                xtreamId: 501,
                streamFormat: 'auto',
            },
            headers: {
                'User-Agent': 'CustomAgent/1.0',
                Origin: 'https://origin.example.com',
                Referer: 'https://ref.example.com/live',
            },
        });
    });

    it.each([
        {
            name: 'success',
            result: { success: true, id: 12 },
            method: 'success' as const,
            key: 'EPG.PROGRAM_DIALOG.SCHEDULED_SUCCESS',
        },
        {
            name: 'already-scheduled',
            result: {
                success: false,
                id: 12,
                reason: 'already-scheduled' as const,
            },
            method: 'info' as const,
            key: 'EPG.PROGRAM_DIALOG.SCHEDULED_ALREADY_EXISTS',
        },
        {
            name: 'errorCode',
            result: {
                success: false,
                errorCode: DVR_ERROR_CODES.INVALID_RECORDING_FOLDER,
            },
            method: 'error' as const,
            key: 'RECORDINGS.ERRORS.DVR_INVALID_RECORDING_FOLDER',
        },
        {
            name: 'generic failure',
            result: { success: false, error: 'Failed' },
            method: 'error' as const,
            key: 'EPG.PROGRAM_DIALOG.SCHEDULE_FAILED',
        },
    ])(
        'shows translated notification on $name',
        async ({ result, method, key }) => {
            const { recordings, notifications } = createServiceMocks({
                scheduleResult: result,
            });
            const program = createProgram(
                Date.parse('2026-12-09T18:00:00.000Z'),
                Date.parse('2026-12-09T19:00:00.000Z')
            );

            await scheduleXtreamDvrRecording(
                syntheticPlaylist,
                syntheticChannel,
                program,
                {
                    recordings,
                    notifications,
                    directory: () => '',
                    offsetMinutes: () => 0,
                    streamFormat: () => 'auto',
                }
            );

            expect(notifications[method]).toHaveBeenCalledWith(key);
        }
    );

    it('handles cancel-dvr activation via stopRecording', async () => {
        const { recordings, notifications } = createServiceMocks();
        const program = createProgram(
            Date.parse('2026-12-09T18:00:00.000Z'),
            Date.parse('2026-12-09T19:00:00.000Z')
        );

        await activateXtreamDvrAction(
            { type: 'cancel-dvr', program, recordingId: 88 },
            syntheticPlaylist,
            syntheticChannel,
            {
                recordings,
                notifications,
                directory: () => '',
                offsetMinutes: () => 0,
                streamFormat: () => 'auto',
            }
        );

        expect(recordings.stopRecording).toHaveBeenCalledWith(88);
    });

    it('implements EpgGuideDvr (canSchedule, findRecordingId, schedule, cancel)', async () => {
        const startMs = Date.parse('2026-12-09T18:00:00.000Z');
        const stopMs = Date.parse('2026-12-09T19:00:00.000Z');
        const futureProgram = createProgram(startMs, stopMs);
        const pastProgram = createProgram(
            Date.parse('2026-12-09T15:00:00.000Z'),
            Date.parse('2026-12-09T16:00:00.000Z')
        );
        const guideChannel: EpgGuideChannel = {
            id: '501',
            number: 1,
            name: 'Synthetic News',
            logoUrl: null,
            epgKey: '7:501:news.example:7',
        };
        const { recordings, notifications } = createServiceMocks({
            recordings: [
                createRecordingRow({
                    id: 42,
                    scheduledStart: new Date(startMs).toISOString(),
                    scheduledStop: new Date(stopMs).toISOString(),
                }),
            ],
        });

        const dvr = createXtreamGuideDvr({
            playlist: () => syntheticPlaylist,
            resolve: (ch) => (ch.id === '501' ? syntheticChannel : undefined),
            recordings,
            notifications,
            directory: () => '/dvr',
            offsetMinutes: () => 0,
            streamFormat: () => 'ts',
        });

        expect(dvr.canSchedule(guideChannel, futureProgram)).toBe(true);
        expect(dvr.canSchedule(guideChannel, pastProgram)).toBe(false);
        expect(
            dvr.canSchedule({ ...guideChannel, id: '999' }, futureProgram)
        ).toBe(false);
        expect(dvr.findRecordingId(guideChannel, futureProgram)).toBe(42);
        expect(dvr.findRecordingId(guideChannel, pastProgram)).toBeNull();

        await dvr.schedule(guideChannel, futureProgram);
        expect(recordings.scheduleDvrRecording).toHaveBeenCalledWith(
            expect.objectContaining({
                directory: '/dvr',
                source: {
                    sourceType: 'xtream',
                    playlistId: 'xtream-pl-1',
                    xtreamId: 501,
                    streamFormat: 'ts',
                },
            })
        );

        await dvr.cancel(42);
        expect(recordings.stopRecording).toHaveBeenCalledWith(42);
    });
});
