import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { TranslateModule } from '@ngx-translate/core';
import {
    StreamResolverService,
    UnifiedRecentDataService,
} from '@iptvnator/portal/shared/data-access';
import {
    PORTAL_PLAYER,
    UnifiedCollectionItem,
} from '@iptvnator/portal/shared/util';
import {
    RecordingsService,
    RuntimeCapabilitiesService,
    SettingsStore,
} from '@iptvnator/services';
import { NotificationService } from '@iptvnator/services/notifications';
import {
    DVR_ERROR_CODES,
    EpgProgram,
    StreamFormat,
    VideoPlayer,
} from '@iptvnator/shared/interfaces';
import { ResizableDirective } from '@iptvnator/ui/components';
import {
    EpgListViewComponent,
    EpgTimelineComponent,
} from '@iptvnator/ui/epg';
import {
    AudioPlayerComponent,
    WebPlayerViewComponent,
} from '@iptvnator/ui/playback';
import { GlobalFavoritesListComponent } from '../global-favorites-list/global-favorites-list.component';
import {
    buildUnifiedLiveDvrSource,
    extractAllowlistedDvrHeaders,
    handleUnifiedLiveDvrAction,
} from './unified-live-dvr';
import { UnifiedLiveTabComponent } from './unified-live-tab.component';
import { buildLiveItem } from './unified-live-tab.spec-data';
import {
    StubAudioPlayerComponent,
    StubEpgTimelineComponent,
    StubGlobalFavoritesListComponent,
    StubResizableDirective,
    StubWebPlayerViewComponent,
} from './unified-live-tab.spec-stubs';

function buildFutureProgram(
    title = 'Evening News',
    offsetHours = 2
): EpgProgram {
    const startMs = Date.now() + offsetHours * 3_600_000;
    const stopMs = startMs + 3_600_000;
    return {
        start: new Date(startMs).toISOString(),
        stop: new Date(stopMs).toISOString(),
        channel: 'ch-1',
        title,
        desc: `${title} summary`,
        category: null,
    };
}

describe('unified-live-dvr', () => {
    function createActionDeps() {
        return {
            recordingsService: {
                supportsDvr: jest.fn().mockReturnValue(true),
                scheduleDvrRecording: jest
                    .fn()
                    .mockResolvedValue({ success: true, id: 101 }),
                stopRecording: jest.fn().mockResolvedValue({ success: true }),
            },
            notifications: {
                success: jest.fn(),
                info: jest.fn(),
                error: jest.fn(),
            },
        };
    }

    it('extracts only allowlisted headers and strips secrets', () => {
        const result = extractAllowlistedDvrHeaders({
            streamUrl: 'https://example.com/live.m3u8',
            title: 'Channel 1',
            headers: {
                'user-agent': 'PlayerAgent/1.0',
                Origin: 'https://origin.example',
                Referer: 'https://ref.example',
                Cookie: 'session=secret-cookie',
                Authorization: 'Bearer secret-token',
                'X-User-Agent': 'MAG250',
            },
        });

        expect(result).toEqual({
            headers: {
                'User-Agent': 'PlayerAgent/1.0',
                Origin: 'https://origin.example',
                Referer: 'https://ref.example',
            },
            userAgent: 'PlayerAgent/1.0',
            origin: 'https://origin.example',
            referer: 'https://ref.example',
        });
    });

    it('schedules M3U DVR recording with clean url, allowlisted headers, and EPG offset', async () => {
        const deps = createActionDeps();
        const item = buildLiveItem('m3u');
        const program = buildFutureProgram('M3U Special', 2);

        await handleUnifiedLiveDvrAction(
            { program, type: 'schedule-dvr' },
            {
                activeItem: item,
                activeDetail: {
                    epgMode: 'm3u',
                    playback: {
                        streamUrl: 'https://example.com/m3u.m3u8',
                        title: 'M3U Live',
                        headers: {
                            'User-Agent': 'M3UAgent/2.0',
                            Referer: 'https://m3u-ref.example',
                            Cookie: 'secret=1',
                        },
                    },
                    channel: {
                        id: 'm3u-channel',
                        name: 'M3U Live',
                        url: 'https://example.com/m3u-clean.m3u8',
                        group: { title: 'News' },
                        tvg: {
                            id: 'm3u-channel',
                            name: 'M3U Live',
                            url: '',
                            logo: 'm3u.png',
                            rec: '',
                        },
                        http: {
                            referrer: '',
                            'user-agent': '',
                            origin: 'https://m3u-origin.example',
                        },
                        radio: 'false',
                        epgParams: '',
                    },
                },
                recordingMetadata: {
                    channelName: 'M3U Live',
                    playlistId: item.playlistId,
                    playlistName: item.playlistName,
                    sourceType: 'm3u',
                    epgChannelId: 'm3u-channel',
                    sourceItemKey: item.uid,
                },
                isRadioSelection: false,
                offsetMinutes: 60,
                recordingFolder: '  /recordings/tv  ',
                ...deps,
            }
        );

        expect(deps.recordingsService.scheduleDvrRecording).toHaveBeenCalledTimes(1);
        const payload =
            deps.recordingsService.scheduleDvrRecording.mock.calls[0][0];
        expect(payload.source).toEqual({
            sourceType: 'm3u',
            playlistId: 'pl-1',
            channelId: 'm3u-channel',
            streamUrl: 'https://example.com/m3u-clean.m3u8',
        });
        expect(payload.directory).toBe('/recordings/tv');
        expect(payload.headers).toEqual({
            'User-Agent': 'M3UAgent/2.0',
            Origin: 'https://m3u-origin.example',
            Referer: 'https://m3u-ref.example',
        });
        expect(payload.headers).not.toHaveProperty('Cookie');
        expect(payload.metadata.currentProgram).toEqual({
            title: 'M3U Special',
            description: 'M3U Special summary',
            start: program.start,
            stop: program.stop,
        });
        const expectedStartMs = Date.parse(program.start) + 60 * 60_000;
        expect(Date.parse(payload.scheduledStart)).toBe(expectedStartMs);
        expect(deps.notifications.success).toHaveBeenCalledWith(
            'EPG.PROGRAM_DIALOG.SCHEDULED_SUCCESS'
        );
    });

    it('schedules Xtream DVR recording with xtreamId and configured streamFormat', async () => {
        const deps = createActionDeps();
        const item = buildLiveItem('xtream');
        const program = buildFutureProgram('Xtream Match');

        await handleUnifiedLiveDvrAction(
            { program, type: 'schedule-dvr' },
            {
                activeItem: item,
                activeDetail: {
                    epgMode: 'portal',
                    playback: {
                        streamUrl:
                            'https://example.com/live/demo-user/demo-pass/20.ts',
                        title: 'Xtream Live',
                        userAgent: 'VLC/3.0.18',
                    },
                },
                recordingMetadata: {
                    channelName: 'Xtream Live',
                    playlistId: item.playlistId,
                    sourceType: 'xtream',
                    epgChannelId: 'xtream:pl-2:20',
                    sourceItemKey: item.uid,
                },
                isRadioSelection: false,
                offsetMinutes: 0,
                streamFormat: StreamFormat.TsStreamFormat,
                ...deps,
            }
        );

        const payload =
            deps.recordingsService.scheduleDvrRecording.mock.calls[0][0];
        expect(payload.source).toEqual({
            sourceType: 'xtream',
            playlistId: 'pl-2',
            xtreamId: 20,
            streamFormat: 'ts',
        });
        expect(payload.userAgent).toBe('VLC/3.0.18');
        expect(deps.notifications.success).toHaveBeenCalledWith(
            'EPG.PROGRAM_DIALOG.SCHEDULED_SUCCESS'
        );
    });

    it('schedules Stalker DVR recording with cmd and link flags and strips auth headers', async () => {
        const deps = createActionDeps();
        const item: UnifiedCollectionItem = {
            ...buildLiveItem('stalker'),
            stalkerCmd: 'ffmpeg http://stalker.example/30',
            stalkerItem: {
                id: '30',
                cmd: 'ffmpeg http://stalker.example/30',
                use_http_tmp_link: '1',
                use_load_balancing: '0',
            },
        };
        const program = buildFutureProgram('Stalker Film');

        await handleUnifiedLiveDvrAction(
            { program, type: 'schedule-dvr' },
            {
                activeItem: item,
                activeDetail: {
                    epgMode: 'portal',
                    playback: {
                        streamUrl: 'http://stalker.example/play?token=ephemeral',
                        title: 'Stalker Live',
                        headers: {
                            'User-Agent': 'MAG250',
                            Referer: 'http://stalker.example',
                            Cookie: 'mac=00:1A:79:00:00:01',
                            Authorization: 'Bearer ephemeral-token',
                        },
                    },
                },
                recordingMetadata: {
                    channelName: 'Stalker Live',
                    playlistId: item.playlistId,
                    sourceType: 'stalker',
                    epgChannelId: 'stalker:pl-3:30',
                    sourceItemKey: item.uid,
                },
                isRadioSelection: false,
                offsetMinutes: 0,
                ...deps,
            }
        );

        const payload =
            deps.recordingsService.scheduleDvrRecording.mock.calls[0][0];
        expect(payload.source).toEqual({
            sourceType: 'stalker',
            playlistId: 'pl-3',
            channelId: '30',
            cmd: 'ffmpeg http://stalker.example/30',
            useHttpTmpLink: '1',
            useLoadBalancing: '0',
        });
        expect(payload.headers).toEqual({
            'User-Agent': 'MAG250',
            Referer: 'http://stalker.example',
        });
        expect(payload.headers).not.toHaveProperty('Cookie');
        expect(payload.headers).not.toHaveProperty('Authorization');
        expect(deps.notifications.success).toHaveBeenCalledWith(
            'EPG.PROGRAM_DIALOG.SCHEDULED_SUCCESS'
        );
    });

    it('cancels scheduled or active DVR recording and reports errors', async () => {
        const deps = createActionDeps();
        const program = buildFutureProgram('Cancelable Show');

        await handleUnifiedLiveDvrAction(
            { program, type: 'cancel-dvr', recordingId: 77 },
            {
                activeItem: buildLiveItem('xtream'),
                activeDetail: {
                    epgMode: 'portal',
                    playback: {
                        streamUrl: 'https://example.com/xtream.m3u8',
                        title: 'Xtream Live',
                    },
                },
                recordingMetadata: null,
                isRadioSelection: false,
                offsetMinutes: 0,
                ...deps,
            }
        );
        expect(deps.recordingsService.stopRecording).toHaveBeenCalledWith(77);
        expect(deps.notifications.error).not.toHaveBeenCalled();

        deps.recordingsService.stopRecording.mockResolvedValueOnce({
            success: false,
            error: 'stop failed',
        });
        await handleUnifiedLiveDvrAction(
            { program, type: 'cancel-dvr', recordingId: 77 },
            {
                activeItem: buildLiveItem('xtream'),
                activeDetail: {
                    epgMode: 'portal',
                    playback: {
                        streamUrl: 'https://example.com/xtream.m3u8',
                        title: 'Xtream Live',
                    },
                },
                recordingMetadata: null,
                isRadioSelection: false,
                offsetMinutes: 0,
                ...deps,
            }
        );
        expect(deps.notifications.error).toHaveBeenCalledWith(
            'DOWNLOADS.ACTION_FAILED'
        );
    });

    it('notifies duplicate, typed errorCode, and invalid-range schedule results', async () => {
        const deps = createActionDeps();
        const item = buildLiveItem('xtream');
        const detail = {
            epgMode: 'portal' as const,
            playback: {
                streamUrl: 'https://example.com/xtream.m3u8',
                title: 'Xtream Live',
            },
        };
        const baseContext = {
            activeItem: item,
            activeDetail: detail,
            recordingMetadata: null,
            isRadioSelection: false,
            offsetMinutes: 0,
            ...deps,
        };

        deps.recordingsService.scheduleDvrRecording.mockResolvedValueOnce({
            success: false,
            reason: 'already-scheduled',
        });
        await handleUnifiedLiveDvrAction(
            { program: buildFutureProgram(), type: 'schedule-dvr' },
            baseContext
        );
        expect(deps.notifications.info).toHaveBeenCalledWith(
            'EPG.PROGRAM_DIALOG.SCHEDULED_ALREADY_EXISTS'
        );

        deps.recordingsService.scheduleDvrRecording.mockResolvedValueOnce({
            success: false,
            errorCode: DVR_ERROR_CODES.INVALID_RECORDING_FOLDER,
        });
        await handleUnifiedLiveDvrAction(
            { program: buildFutureProgram(), type: 'schedule-dvr' },
            baseContext
        );
        expect(deps.notifications.error).toHaveBeenCalledWith(
            'RECORDINGS.ERRORS.DVR_INVALID_RECORDING_FOLDER'
        );

        await handleUnifiedLiveDvrAction(
            { program: buildFutureProgram('Ended', -3), type: 'schedule-dvr' },
            baseContext
        );
        expect(deps.notifications.error).toHaveBeenCalledWith(
            'RECORDINGS.ERRORS.DVR_SCHEDULE_INVALID_RANGE'
        );
    });

    it('guards against radio selections, missing source data, and unavailable DVR capability', async () => {
        const deps = createActionDeps();
        const radioItem = { ...buildLiveItem('m3u'), radio: 'true' };
        const detail = {
            epgMode: 'm3u' as const,
            playback: {
                streamUrl: 'https://example.com/radio.mp3',
                title: 'Radio',
            },
        };

        expect(buildUnifiedLiveDvrSource(radioItem, detail)).toBeNull();
        expect(
            buildUnifiedLiveDvrSource(
                { ...buildLiveItem('stalker'), stalkerCmd: '' },
                detail
            )
        ).toBeNull();
        expect(
            buildUnifiedLiveDvrSource(
                {
                    ...buildLiveItem('stalker'),
                    stalkerCmd: undefined,
                    stalkerItem: {
                        cmd: 'ffmpeg http://stalker.example/fallback-30',
                        use_http_tmp_link: '0',
                    },
                },
                detail
            )
        ).toEqual({
            sourceType: 'stalker',
            playlistId: 'pl-3',
            channelId: '30',
            cmd: 'ffmpeg http://stalker.example/fallback-30',
            useHttpTmpLink: '0',
        });

        await handleUnifiedLiveDvrAction(
            { program: buildFutureProgram(), type: 'schedule-dvr' },
            {
                activeItem: radioItem,
                activeDetail: detail,
                recordingMetadata: null,
                isRadioSelection: true,
                offsetMinutes: 0,
                ...deps,
            }
        );

        deps.recordingsService.supportsDvr.mockReturnValue(false);
        await handleUnifiedLiveDvrAction(
            { program: buildFutureProgram(), type: 'schedule-dvr' },
            {
                activeItem: buildLiveItem('m3u'),
                activeDetail: detail,
                recordingMetadata: null,
                isRadioSelection: false,
                offsetMinutes: 0,
                ...deps,
            }
        );
        await handleUnifiedLiveDvrAction(
            {
                program: buildFutureProgram(),
                type: 'cancel-dvr',
                recordingId: 11,
            },
            {
                activeItem: buildLiveItem('m3u'),
                activeDetail: detail,
                recordingMetadata: null,
                isRadioSelection: false,
                offsetMinutes: 0,
                ...deps,
            }
        );

        expect(deps.recordingsService.scheduleDvrRecording).not.toHaveBeenCalled();
        expect(deps.recordingsService.stopRecording).not.toHaveBeenCalled();
    });

    describe('UnifiedLiveTabComponent DVR wiring', () => {
        let fixture: ComponentFixture<UnifiedLiveTabComponent>;
        let component: UnifiedLiveTabComponent;
        let epgViewMode: ReturnType<typeof signal<'timeline' | 'list'>>;
        let supportsDvr: ReturnType<typeof signal<boolean>>;
        let recordingsService: {
            supportsDvr: ReturnType<typeof signal<boolean>>;
            scheduleDvrRecording: jest.Mock;
            stopRecording: jest.Mock;
            updatePrograms: jest.Mock;
            activeRecordings: ReturnType<typeof signal<never[]>>;
            scheduledRecordings: ReturnType<typeof signal<never[]>>;
            recordings: ReturnType<typeof signal<never[]>>;
        };
        let streamResolver: {
            resolveLiveDetail: jest.Mock;
            loadEpgItems: jest.Mock;
            resolveM3uPlaybackDetail: jest.Mock;
            resolveXtreamCatchupUrl: jest.Mock;
            loadM3uProgramsForItem: jest.Mock;
            loadEpgForItems: jest.Mock;
        };
        let notifications: {
            success: jest.Mock;
            info: jest.Mock;
            error: jest.Mock;
        };

        beforeEach(async () => {
            epgViewMode = signal<'timeline' | 'list'>('timeline');
            supportsDvr = signal(true);
            recordingsService = {
                supportsDvr,
                scheduleDvrRecording: jest
                    .fn()
                    .mockResolvedValue({ success: true, id: 5 }),
                stopRecording: jest.fn().mockResolvedValue({ success: true }),
                updatePrograms: jest.fn().mockResolvedValue({ success: true }),
                activeRecordings: signal([]),
                scheduledRecordings: signal([]),
                recordings: signal([]),
            };
            streamResolver = {
                loadEpgItems: jest.fn().mockResolvedValue([]),
                resolveLiveDetail: jest.fn().mockResolvedValue({
                    epgMode: 'portal',
                    playback: {
                        streamUrl: 'https://example.com/xtream.m3u8',
                        title: 'Xtream Live',
                    },
                    epgItems: [],
                }),
                resolveM3uPlaybackDetail: jest.fn(),
                resolveXtreamCatchupUrl: jest.fn().mockResolvedValue(null),
                loadM3uProgramsForItem: jest.fn().mockResolvedValue([]),
                loadEpgForItems: jest.fn().mockResolvedValue(new Map()),
            };
            notifications = {
                success: jest.fn(),
                info: jest.fn(),
                error: jest.fn(),
            };

            await TestBed.configureTestingModule({
                imports: [TranslateModule.forRoot(), UnifiedLiveTabComponent],
                providers: [
                    { provide: StreamResolverService, useValue: streamResolver },
                    {
                        provide: UnifiedRecentDataService,
                        useValue: { recordLivePlayback: jest.fn() },
                    },
                    {
                        provide: RuntimeCapabilitiesService,
                        useValue: {
                            supportsProviderEpg: true,
                            supportsProviderCatchUp: true,
                            supportsEpg: true,
                            supportsDvrRecording: true,
                        },
                    },
                    {
                        provide: SettingsStore,
                        useValue: {
                            openStreamOnDoubleClick: signal(false),
                            player: signal(VideoPlayer.VideoJs),
                            stripCountryPrefix: signal(false),
                            resolvedEpgViewMode: epgViewMode,
                            resolvedEpgOffsetMinutes: signal(0),
                            streamFormat: signal(StreamFormat.AutoStreamFormat),
                            recordingFolder: signal(''),
                        },
                    },
                    {
                        provide: PORTAL_PLAYER,
                        useValue: {
                            isEmbeddedPlayer: jest.fn().mockReturnValue(true),
                            openResolvedPlayback: jest.fn(),
                            openExternalPlayback: jest.fn(),
                        },
                    },
                    { provide: RecordingsService, useValue: recordingsService },
                    { provide: NotificationService, useValue: notifications },
                ],
            })
                .overrideComponent(UnifiedLiveTabComponent, {
                    remove: {
                        imports: [
                            AudioPlayerComponent,
                            EpgListViewComponent,
                            EpgTimelineComponent,
                            GlobalFavoritesListComponent,
                            ResizableDirective,
                            WebPlayerViewComponent,
                        ],
                    },
                    add: {
                        imports: [
                            StubAudioPlayerComponent,
                            StubEpgTimelineComponent,
                            StubGlobalFavoritesListComponent,
                            StubResizableDirective,
                            StubWebPlayerViewComponent,
                        ],
                    },
                })
                .compileComponents();

            fixture = TestBed.createComponent(UnifiedLiveTabComponent);
            component = fixture.componentInstance;
        });

        it('passes dvrAvailable and dvrContext to both timeline and list views and routes DVR events', async () => {
            const item = buildLiveItem('xtream');
            fixture.componentRef.setInput('items', [item]);
            fixture.detectChanges();
            await fixture.whenStable();

            await component.onChannelSelected(component.channelsForList()[0]);
            fixture.detectChanges();
            await fixture.whenStable();

            const timeline = fixture.debugElement.query(
                By.directive(StubEpgTimelineComponent)
            ).componentInstance as StubEpgTimelineComponent;
            expect(timeline.dvrAvailable()).toBe(true);
            expect(timeline.dvrContext()).toEqual({
                playlistId: 'pl-2',
                epgChannelId: 'xtream:pl-2:20',
                sourceItemKey: 'xtream::pl-2::20',
                channelName: 'Xtream Live',
            });

            const program = buildFutureProgram('Scheduled News');
            timeline.programActivated.emit({ program, type: 'schedule-dvr' });
            await fixture.whenStable();

            expect(recordingsService.scheduleDvrRecording).toHaveBeenCalledTimes(
                1
            );
            expect(streamResolver.resolveXtreamCatchupUrl).not.toHaveBeenCalled();

            epgViewMode.set('list');
            fixture.detectChanges();
            const listView = fixture.debugElement.query(
                By.directive(StubEpgTimelineComponent)
            ).componentInstance as StubEpgTimelineComponent;
            expect(listView.dvrAvailable()).toBe(true);

            listView.programActivated.emit({
                program,
                type: 'cancel-dvr',
                recordingId: 5,
            });
            await fixture.whenStable();

            expect(recordingsService.stopRecording).toHaveBeenCalledWith(5);

            supportsDvr.set(false);
            fixture.detectChanges();
            expect(listView.dvrAvailable()).toBe(false);
            expect(listView.dvrContext()).toBeNull();
        });
    });
});
