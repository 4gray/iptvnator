import type { PlaylistMeta, RecordingStartMetadata } from '@iptvnator/shared/interfaces';
import type { EpgProgram } from '@iptvnator/shared/interfaces';
import type { StalkerItvChannel } from '@iptvnator/portal/stalker/data-access';
import {
    buildStalkerEpgDvrContext,
    handleStalkerEpgProgramActivation,
    resolveStalkerDvrHeaders,
} from './stalker-dvr-actions.util';

function makePlaylist(overrides: Partial<PlaylistMeta> = {}): PlaylistMeta {
    return {
        _id: 'stalker-pl-1',
        title: 'Synthetic Stalker Portal',
        count: 10,
        importDate: '2026-01-01T00:00:00.000Z',
        lastUsage: '2026-01-01T00:00:00.000Z',
        autoRefresh: false,
        portalUrl: 'http://portal.example/stalker_portal/c',
        macAddress: '00:1A:79:00:00:01',
        userAgent: 'SyntheticUA/1.0',
        origin: 'http://portal.example',
        referrer: 'http://portal.example/c/',
        username: 'demo-user',
        password: 'demo-password',
        ...overrides,
    };
}

function makeChannel(
    overrides: Partial<StalkerItvChannel> = {}
): StalkerItvChannel {
    return {
        id: '101',
        cmd: 'ffmpeg http://stream.example/live/101.ts',
        name: 'Channel 101',
        o_name: 'Channel One Oh One',
        logo: 'http://portal.example/logo.png',
        use_http_tmp_link: 1,
        use_load_balancing: 0,
        ...overrides,
    };
}

function makeProgram(overrides: Partial<EpgProgram> = {}): EpgProgram {
    return {
        start: '2026-12-09T18:00:00.000Z',
        stop: '2026-12-09T19:00:00.000Z',
        channel: '101',
        title: 'Evening Synthetic Show',
        desc: 'Programme details',
        category: 'News',
        ...overrides,
    };
}

function makeMetadata(
    overrides: Partial<RecordingStartMetadata> = {}
): RecordingStartMetadata {
    return {
        channelName: 'Channel One Oh One',
        channelLogoUrl: 'http://portal.example/logo.png',
        playlistId: 'stalker-pl-1',
        playlistName: 'Synthetic Stalker Portal',
        sourceType: 'stalker',
        epgChannelId: 'stalker:stalker-pl-1:101',
        ...overrides,
    };
}

describe('stalker-dvr-actions.util', () => {
    describe('buildStalkerEpgDvrContext', () => {
        it('builds EpgDvrContext aligned with recordingMetadata', () => {
            const context = buildStalkerEpgDvrContext({
                item: makeChannel(),
                playlist: makePlaylist(),
                isRadioMode: false,
                recordingMetadata: makeMetadata({ sourceItemKey: 'stalker:101' }),
            });

            expect(context).toEqual({
                playlistId: 'stalker-pl-1',
                epgChannelId: 'stalker:stalker-pl-1:101',
                sourceItemKey: 'stalker:101',
                channelName: 'Channel One Oh One',
            });
        });

        it('returns null in radio mode, missing playlist, missing id, or missing cmd', () => {
            expect(
                buildStalkerEpgDvrContext({
                    item: makeChannel(),
                    playlist: makePlaylist(),
                    isRadioMode: true,
                })
            ).toBeNull();
            expect(
                buildStalkerEpgDvrContext({
                    item: makeChannel({ cmd: '   ' }),
                    playlist: makePlaylist(),
                    isRadioMode: false,
                })
            ).toBeNull();
            expect(
                buildStalkerEpgDvrContext({
                    item: makeChannel({ id: '' as unknown as string }),
                    playlist: makePlaylist(),
                    isRadioMode: false,
                })
            ).toBeNull();
            expect(
                buildStalkerEpgDvrContext({
                    item: makeChannel(),
                    playlist: null,
                    isRadioMode: false,
                })
            ).toBeNull();
        });
    });

    describe('resolveStalkerDvrHeaders', () => {
        it('returns only allowlisted non-secret headers and strips control chars', () => {
            const resolved = resolveStalkerDvrHeaders(
                makePlaylist({
                    userAgent: '  CustomPlayer/2.0  ',
                    origin: 'http://portal.example',
                    referrer: 'bad\nheader',
                })
            );

            expect(resolved).toEqual({
                headers: {
                    'User-Agent': 'CustomPlayer/2.0',
                    Origin: 'http://portal.example',
                },
                userAgent: 'CustomPlayer/2.0',
                origin: 'http://portal.example',
            });
            expect(JSON.stringify(resolved)).not.toContain('demo-password');
            expect(JSON.stringify(resolved)).not.toContain('00:1A:79');
        });
    });

    describe('handleStalkerEpgProgramActivation', () => {
        const createDeps = () => ({
            recordingsService: {
                supportsDvr: jest.fn(() => true),
                scheduleDvrRecording: jest
                    .fn()
                    .mockResolvedValue({ success: true, id: 42 }),
                stopRecording: jest.fn().mockResolvedValue({ success: true }),
            },
            notifications: {
                success: jest.fn(),
                info: jest.fn(),
                error: jest.fn(),
            },
        });

        it('schedules Stalker DVR with offset boundaries, channel flags, allowlisted headers, and success toast', async () => {
            const deps = createDeps();

            await handleStalkerEpgProgramActivation({
                event: { program: makeProgram(), type: 'schedule-dvr' },
                item: makeChannel({
                    use_http_tmp_link: '1',
                    use_load_balancing: false,
                }),
                playlist: makePlaylist(),
                isRadioMode: false,
                offsetMinutes: 30,
                recordingFolder: '/synthetic/recordings',
                recordingMetadata: makeMetadata(),
                channelLogo: 'http://portal.example/logo.png',
                ...deps,
            });

            expect(
                deps.recordingsService.scheduleDvrRecording
            ).toHaveBeenCalledWith({
                scheduledStart: '2026-12-09T18:30:00.000Z',
                scheduledStop: '2026-12-09T19:30:00.000Z',
                directory: '/synthetic/recordings',
                metadata: {
                    channelName: 'Channel One Oh One',
                    channelLogoUrl: 'http://portal.example/logo.png',
                    playlistId: 'stalker-pl-1',
                    playlistName: 'Synthetic Stalker Portal',
                    sourceType: 'stalker',
                    epgChannelId: 'stalker:stalker-pl-1:101',
                    currentProgram: {
                        title: 'Evening Synthetic Show',
                        description: 'Programme details',
                        start: '2026-12-09T18:00:00.000Z',
                        stop: '2026-12-09T19:00:00.000Z',
                    },
                },
                source: {
                    sourceType: 'stalker',
                    playlistId: 'stalker-pl-1',
                    channelId: '101',
                    cmd: 'ffmpeg http://stream.example/live/101.ts',
                    useHttpTmpLink: '1',
                    useLoadBalancing: false,
                },
                headers: {
                    'User-Agent': 'SyntheticUA/1.0',
                    Origin: 'http://portal.example',
                    Referer: 'http://portal.example/c/',
                },
                userAgent: 'SyntheticUA/1.0',
                origin: 'http://portal.example',
                referer: 'http://portal.example/c/',
            });
            expect(deps.notifications.success).toHaveBeenCalledWith(
                'EPG.PROGRAM_DIALOG.SCHEDULED_SUCCESS'
            );
        });

        it('reports already-scheduled and DVR error codes cleanly', async () => {
            const deps = createDeps();
            deps.recordingsService.scheduleDvrRecording.mockResolvedValueOnce({
                success: false,
                reason: 'already-scheduled',
            });

            await handleStalkerEpgProgramActivation({
                event: { program: makeProgram(), type: 'schedule-dvr' },
                item: makeChannel(),
                playlist: makePlaylist(),
                isRadioMode: false,
                offsetMinutes: 0,
                recordingFolder: '',
                recordingMetadata: makeMetadata(),
                ...deps,
            });
            expect(deps.notifications.info).toHaveBeenCalledWith(
                'EPG.PROGRAM_DIALOG.SCHEDULED_ALREADY_EXISTS'
            );

            deps.recordingsService.scheduleDvrRecording.mockResolvedValueOnce({
                success: false,
                errorCode: 'DVR_INVALID_RECORDING_FOLDER',
            });
            await handleStalkerEpgProgramActivation({
                event: { program: makeProgram(), type: 'schedule-dvr' },
                item: makeChannel(),
                playlist: makePlaylist(),
                isRadioMode: false,
                offsetMinutes: 0,
                recordingFolder: '/bad/folder',
                recordingMetadata: makeMetadata(),
                ...deps,
            });
            expect(deps.notifications.error).toHaveBeenCalledWith(
                'RECORDINGS.ERRORS.DVR_INVALID_RECORDING_FOLDER'
            );
        });

        it('rejects invalid programme ranges and missing cmd without calling IPC', async () => {
            const deps = createDeps();

            await handleStalkerEpgProgramActivation({
                event: {
                    program: makeProgram({
                        start: '2026-12-09T19:00:00.000Z',
                        stop: '2026-12-09T18:00:00.000Z',
                    }),
                    type: 'schedule-dvr',
                },
                item: makeChannel(),
                playlist: makePlaylist(),
                isRadioMode: false,
                offsetMinutes: 0,
                recordingFolder: '',
                recordingMetadata: makeMetadata(),
                ...deps,
            });
            expect(
                deps.recordingsService.scheduleDvrRecording
            ).not.toHaveBeenCalled();
            expect(deps.notifications.error).toHaveBeenCalledWith(
                'RECORDINGS.ERRORS.DVR_SCHEDULE_INVALID_RANGE'
            );

            await handleStalkerEpgProgramActivation({
                event: { program: makeProgram(), type: 'schedule-dvr' },
                item: makeChannel({ cmd: '' }),
                playlist: makePlaylist(),
                isRadioMode: false,
                offsetMinutes: 0,
                recordingFolder: '',
                recordingMetadata: makeMetadata(),
                ...deps,
            });
            expect(
                deps.recordingsService.scheduleDvrRecording
            ).not.toHaveBeenCalled();
            expect(deps.notifications.error).toHaveBeenCalledWith(
                'EPG.PROGRAM_DIALOG.SCHEDULE_FAILED'
            );
        });

        it('cancels a scheduled or active DVR recording on cancel-dvr', async () => {
            const deps = createDeps();

            await handleStalkerEpgProgramActivation({
                event: {
                    program: makeProgram(),
                    type: 'cancel-dvr',
                    recordingId: 99,
                },
                item: makeChannel(),
                playlist: makePlaylist(),
                isRadioMode: false,
                offsetMinutes: 0,
                recordingFolder: '',
                recordingMetadata: makeMetadata(),
                ...deps,
            });

            expect(deps.recordingsService.stopRecording).toHaveBeenCalledWith(
                99
            );
        });

        it('ignores non-DVR activation events', async () => {
            const deps = createDeps();

            await handleStalkerEpgProgramActivation({
                event: { program: makeProgram(), type: 'timeshift' },
                item: makeChannel(),
                playlist: makePlaylist(),
                isRadioMode: false,
                offsetMinutes: 0,
                recordingFolder: '',
                recordingMetadata: makeMetadata(),
                ...deps,
            });

            expect(
                deps.recordingsService.scheduleDvrRecording
            ).not.toHaveBeenCalled();
            expect(deps.recordingsService.stopRecording).not.toHaveBeenCalled();
        });
    });
});
