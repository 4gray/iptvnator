import { signal } from '@angular/core';
import {
    Channel,
    DVR_ERROR_CODES,
    EpgProgram,
    PlaylistMeta,
} from '@iptvnator/shared/interfaces';
import {
    buildM3uDvrSchedulePayload,
    buildM3uEpgDvrContext,
    cancelM3uDvrRecording,
    canScheduleM3uChannelDvr,
    handleM3uDvrActivation,
    scheduleM3uDvrRecording,
    type M3uDvrActionsDeps,
} from './m3u-dvr-actions.util';

function makeChannel(overrides: Partial<Channel> = {}): Channel {
    return {
        id: 'ch-1',
        url: 'https://example.com/live/channel1.m3u8',
        name: 'Channel One',
        group: { title: 'News' },
        tvg: {
            id: 'ch1.tv',
            name: 'Channel One TV',
            url: '',
            logo: 'https://example.com/ch1.png',
            rec: '',
        },
        http: {
            referrer: '',
            'user-agent': '',
            origin: '',
        },
        radio: 'false',
        ...overrides,
    } as Channel;
}

function makeProgram(overrides: Partial<EpgProgram> = {}): EpgProgram {
    const startMs = Date.UTC(2026, 11, 10, 14, 0, 0);
    const stopMs = Date.UTC(2026, 11, 10, 15, 0, 0);
    return {
        start: new Date(startMs).toISOString(),
        stop: new Date(stopMs).toISOString(),
        startTimestamp: Math.floor(startMs / 1000),
        stopTimestamp: Math.floor(stopMs / 1000),
        channel: 'ch1.tv',
        title: 'Afternoon Report',
        desc: 'Daily news briefing',
        category: null,
        ...overrides,
    };
}

function makeDeps(overrides: Partial<{
    supportsDvr: boolean;
    scheduleResult: Awaited<ReturnType<M3uDvrActionsDeps['recordingsService']['scheduleDvrRecording']>>;
    stopResult: Awaited<ReturnType<M3uDvrActionsDeps['recordingsService']['stopRecording']>>;
}> = {}): {
    deps: M3uDvrActionsDeps;
    scheduleDvrRecording: jest.Mock;
    stopRecording: jest.Mock;
    notifications: { success: jest.Mock; info: jest.Mock; error: jest.Mock };
} {
    const scheduleDvrRecording = jest.fn().mockResolvedValue(
        overrides.scheduleResult ?? { success: true, id: 101 }
    );
    const stopRecording = jest.fn().mockResolvedValue(
        overrides.stopResult ?? { success: true }
    );
    const notifications = {
        success: jest.fn(),
        info: jest.fn(),
        error: jest.fn(),
    };
    return {
        deps: {
            recordingsService: {
                supportsDvr: () => overrides.supportsDvr ?? true,
                scheduleDvrRecording,
                stopRecording,
            },
            notifications,
            settingsStore: {
                resolvedEpgOffsetMinutes: signal(0),
                getRecordingFolder: () => '',
            },
        },
        scheduleDvrRecording,
        stopRecording,
        notifications,
    };
}

describe('m3u-dvr-actions.util', () => {
    it('gates M3U channels by stream URL, non-radio, and non-movie status', () => {
        expect(canScheduleM3uChannelDvr(makeChannel())).toBe(true);
        expect(canScheduleM3uChannelDvr(null)).toBe(false);
        expect(canScheduleM3uChannelDvr(makeChannel({ url: '   ' }))).toBe(false);
        expect(canScheduleM3uChannelDvr(makeChannel({ radio: 'true' }))).toBe(
            false
        );
        expect(
            canScheduleM3uChannelDvr(
                makeChannel({
                    url: 'https://example.com/movies/feature-film.mkv',
                    name: 'Feature Film',
                })
            )
        ).toBe(false);
    });

    it('builds EpgDvrContext consistent with recordingMetadata', () => {
        const channel = makeChannel();
        expect(buildM3uEpgDvrContext(channel, 'pl-1')).toEqual({
            playlistId: 'pl-1',
            epgChannelId: 'ch1.tv',
            sourceItemKey: 'ch-1',
            channelName: 'Channel One',
        });

        const fallbackChannel = makeChannel({
            id: 'ch-2',
            name: '   ',
            tvg: { id: '', name: 'Tvg Name', url: '', logo: '', rec: '' },
        });
        expect(buildM3uEpgDvrContext(fallbackChannel, undefined)).toEqual({
            playlistId: null,
            epgChannelId: 'Tvg Name',
            sourceItemKey: 'ch-2',
            channelName: 'Tvg Name',
        });
        expect(buildM3uEpgDvrContext(null, 'pl-1')).toBeNull();
    });

    it('builds M3U DVR schedule payload with shifted boundaries and allowlisted headers', () => {
        const channel = makeChannel({
            http: {
                'user-agent': 'ChannelAgent/1.0',
                referrer: '',
                origin: 'https://channel.example.test',
                cookie: 'secret=1',
                authorization: 'Bearer secret',
            } as Channel['http'],
        });
        const playlistMeta = {
            _id: 'pl-meta',
            title: 'Synthetic Playlist',
            userAgent: 'PlaylistAgent/2.0',
            referrer: 'https://playlist.example.test/ref',
            origin: 'https://playlist.example.test',
        } as PlaylistMeta;
        const program = makeProgram();

        const payload = buildM3uDvrSchedulePayload({
            channel,
            program,
            playlistId: 'pl-1',
            playlistMeta,
            offsetMinutes: 30,
            directory: '/tmp/recordings',
        });

        expect(payload).toEqual({
            scheduledStart: '2026-12-10T14:30:00.000Z',
            scheduledStop: '2026-12-10T15:30:00.000Z',
            directory: '/tmp/recordings',
            metadata: {
                channelName: 'Channel One',
                channelLogoUrl: 'https://example.com/ch1.png',
                playlistId: 'pl-1',
                playlistName: 'Synthetic Playlist',
                sourceType: 'm3u',
                epgChannelId: 'ch1.tv',
                sourceItemKey: 'ch-1',
                currentProgram: {
                    title: 'Afternoon Report',
                    description: 'Daily news briefing',
                    start: program.start,
                    stop: program.stop,
                },
            },
            source: {
                sourceType: 'm3u',
                playlistId: 'pl-1',
                channelId: 'ch-1',
                streamUrl: 'https://example.com/live/channel1.m3u8',
            },
            headers: {
                'User-Agent': 'ChannelAgent/1.0',
                Origin: 'https://channel.example.test',
                Referer: 'https://playlist.example.test/ref',
            },
            userAgent: 'ChannelAgent/1.0',
            origin: 'https://channel.example.test',
            referer: 'https://playlist.example.test/ref',
        });
        expect(payload?.headers).not.toHaveProperty('cookie');
        expect(payload?.headers).not.toHaveProperty('authorization');
    });

    it('schedules DVR and reports success, duplicate, errorCode, and generic failure', async () => {
        const channel = makeChannel();
        const program = makeProgram();

        const ok = makeDeps();
        await expect(
            scheduleM3uDvrRecording(
                { channel, program, playlistId: 'pl-1' },
                ok.deps
            )
        ).resolves.toBe(true);
        expect(ok.scheduleDvrRecording).toHaveBeenCalledTimes(1);
        expect(ok.notifications.success).toHaveBeenCalledWith(
            'EPG.PROGRAM_DIALOG.SCHEDULED_SUCCESS'
        );

        const dup = makeDeps({
            scheduleResult: {
                success: false,
                id: 55,
                reason: 'already-scheduled',
            },
        });
        await expect(
            scheduleM3uDvrRecording(
                { channel, program, playlistId: 'pl-1' },
                dup.deps
            )
        ).resolves.toBe(false);
        expect(dup.notifications.info).toHaveBeenCalledWith(
            'EPG.PROGRAM_DIALOG.SCHEDULED_ALREADY_EXISTS'
        );

        const coded = makeDeps({
            scheduleResult: {
                success: false,
                errorCode: DVR_ERROR_CODES.INVALID_RECORDING_FOLDER,
            },
        });
        await expect(
            scheduleM3uDvrRecording(
                { channel, program, playlistId: 'pl-1' },
                coded.deps
            )
        ).resolves.toBe(false);
        expect(coded.notifications.error).toHaveBeenCalledWith(
            `RECORDINGS.ERRORS.${DVR_ERROR_CODES.INVALID_RECORDING_FOLDER}`
        );

        const generic = makeDeps({
            scheduleResult: { success: false, error: 'unknown' },
        });
        await expect(
            scheduleM3uDvrRecording(
                { channel, program, playlistId: 'pl-1' },
                generic.deps
            )
        ).resolves.toBe(false);
        expect(generic.notifications.error).toHaveBeenCalledWith(
            'EPG.PROGRAM_DIALOG.SCHEDULE_FAILED'
        );
    });

    it('cancels DVR recordings and handles timeline activation events', async () => {
        const channel = makeChannel();
        const program = makeProgram();

        const ok = makeDeps();
        await expect(cancelM3uDvrRecording(42, ok.deps)).resolves.toBe(true);
        expect(ok.stopRecording).toHaveBeenCalledWith(42);

        const fail = makeDeps({
            stopResult: { success: false, error: 'stop failed' },
        });
        await expect(cancelM3uDvrRecording(42, fail.deps)).resolves.toBe(false);
        expect(fail.notifications.error).toHaveBeenCalledWith(
            'EMBEDDED_MPV.PLAYER.RECORDING_FAILED_TO_STOP'
        );

        const act = makeDeps();
        await handleM3uDvrActivation(
            { type: 'schedule-dvr', program },
            {
                channel,
                playlistId: 'pl-1',
                offsetMinutes: 0,
            },
            act.deps
        );
        expect(act.scheduleDvrRecording).toHaveBeenCalledTimes(1);

        await handleM3uDvrActivation(
            { type: 'cancel-dvr', program, recordingId: 77 },
            {
                channel,
                playlistId: 'pl-1',
                offsetMinutes: 0,
            },
            act.deps
        );
        expect(act.stopRecording).toHaveBeenCalledWith(77);
    });
});
