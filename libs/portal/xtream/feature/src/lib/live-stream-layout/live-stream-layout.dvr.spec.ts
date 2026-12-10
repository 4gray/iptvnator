import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { ActivatedRoute, Router, convertToParamMap } from '@angular/router';
import { MockComponent, MockPipe } from 'ng-mocks';
import { TranslateModule, TranslatePipe } from '@ngx-translate/core';
import { of, Subject } from 'rxjs';
import {
    LiveLayoutSidebarStateService,
    PORTAL_PLAYER,
} from '@iptvnator/portal/shared/util';
import {
    FavoritesService,
    XtreamApiService,
    XtreamFullEpgService,
    XtreamStore,
    XtreamUrlService,
} from '@iptvnator/portal/xtream/data-access';
import {
    EpgSourceSettingsService,
    ParentalLockService,
    RecordingsService,
    RuntimeCapabilitiesService,
    SettingsStore,
} from '@iptvnator/services';
import { NotificationService } from '@iptvnator/services/notifications';
import {
    DVR_ERROR_CODES,
    type DvrScheduleRecordingResult,
    type EpgProgram,
    StreamFormat,
} from '@iptvnator/shared/interfaces';
import {
    EpgArchiveCopyService,
    EpgArchiveDownloadService,
    EpgGuideComponent,
    EpgListViewComponent,
    EpgTimelineComponent,
} from '@iptvnator/ui/epg';
import { WebPlayerViewComponent } from '@iptvnator/ui/playback';
import { GridListComponent } from '@iptvnator/portal/shared/ui';
import { PortalChannelsListComponent } from '../portal-channels-list/portal-channels-list.component';
import { LiveStreamLayoutComponent } from './live-stream-layout.component';
import { XtreamEpgGuideSourceService } from './xtream-epg-guide-source.service';
import {
    playlist,
    sampleChannel,
    StubEpgTimelineComponent,
    StubGridListComponent,
    StubPortalChannelsListComponent,
    StubWebPlayerViewComponent,
} from './live-stream-layout-stubs.spec-data';

describe('LiveStreamLayoutComponent DVR integration', () => {
    let fixture: ComponentFixture<LiveStreamLayoutComponent>;
    let component: LiveStreamLayoutComponent;

    const fixedNow = Date.parse('2026-12-09T12:00:00.000Z');
    const guideTestChannel = { ...sampleChannel, category_id: 1 };
    const selectedItem = signal<unknown>(guideTestChannel);
    const currentPlaylist = signal({
        ...playlist,
        name: 'Synthetic Xtream',
        userAgent: 'SyntheticAgent/2.0',
        origin: 'https://origin.example.test',
        referrer: 'https://ref.example.test',
        allowedOutputFormats: ['m3u8', 'ts'],
    });
    const liveStreams = signal<unknown[]>([guideTestChannel]);
    const supportsDvr = signal(true);
    const epgViewMode = signal<'timeline' | 'list'>('timeline');
    const epgOffsetMinutes = signal(0);
    const recordingFolder = signal('/dvr/synthetic');
    const streamFormat = signal<StreamFormat>(StreamFormat.AutoStreamFormat);

    const scheduledRecordings = signal<
        Array<{
            id: number;
            status: 'scheduled';
            recorderKind: 'dvr-scheduled';
            playlistId: string;
            epgChannelId: string;
            channelName: string;
            scheduledStart: string;
            scheduledStop: string;
        }>
    >([]);
    const recordingsService = {
        supportsDvr,
        recordings: scheduledRecordings,
        scheduledRecordings,
        activeRecordings: signal([]),
        scheduleDvrRecording: jest.fn<
            Promise<DvrScheduleRecordingResult>,
            [unknown]
        >(async () => ({ success: true, id: 33 })),
        stopRecording: jest.fn(async () => ({ success: true })),
        updatePrograms: jest.fn(async () => ({ success: true })),
    };

    const notifications = {
        success: jest.fn(),
        info: jest.fn(),
        error: jest.fn(),
    };

    const xtreamStore = {
        getCategoriesBySelectedType: signal([
            { category_id: 1, category_name: 'News' },
        ]),
        getCategoryItemCounts: signal(new Map([[1, 1]])),
        getPaginatedContent: signal([sampleChannel]),
        hasMoreContent: signal(false),
        epgItems: signal([]),
        currentEpgItem: signal(null),
        isLoadingEpg: signal(false),
        selectedTypeContentLoading: signal(false),
        selectedCategoryId: signal<number | null>(1),
        selectedContentType: signal<'live' | 'vod' | 'series'>('live'),
        selectedItem,
        currentPlaylist,
        liveStreams,
        isContentInitialized: signal(true),
        selectItemsFromSelectedCategory: jest.fn(() => [sampleChannel]),
        constructStreamUrl: jest.fn(() => 'https://stream.example.test/live.m3u8'),
        openPlayer: jest.fn(),
        addRecentItem: jest.fn(),
        setSelectedItem: jest.fn(),
        setSelectedCategory: jest.fn(),
        loadMoreContent: jest.fn(),
    };

    const futureProgram: EpgProgram = {
        channel: 'channel-101',
        title: 'Synthetic Future Show',
        desc: 'Upcoming show',
        category: 'News',
        start: '2026-12-09T13:00:00.000Z',
        stop: '2026-12-09T14:00:00.000Z',
        startTimestamp: Math.floor(Date.parse('2026-12-09T13:00:00.000Z') / 1000),
        stopTimestamp: Math.floor(Date.parse('2026-12-09T14:00:00.000Z') / 1000),
    };

    beforeEach(async () => {
        jest.useFakeTimers({ now: fixedNow });
        supportsDvr.set(true);
        epgViewMode.set('timeline');
        epgOffsetMinutes.set(0);
        recordingFolder.set('/dvr/synthetic');
        streamFormat.set(StreamFormat.AutoStreamFormat);
        selectedItem.set(guideTestChannel);
        liveStreams.set([guideTestChannel]);
        scheduledRecordings.set([]);
        recordingsService.scheduleDvrRecording.mockReset().mockResolvedValue({
            success: true,
            id: 33,
        });
        recordingsService.stopRecording.mockReset().mockResolvedValue({
            success: true,
        });
        notifications.success.mockClear();
        notifications.info.mockClear();
        notifications.error.mockClear();

        await TestBed.configureTestingModule({
            imports: [
                TranslateModule.forRoot(),
                LiveStreamLayoutComponent,
                NoopAnimationsModule,
            ],
            providers: [
                {
                    provide: EpgArchiveDownloadService,
                    useValue: { start: jest.fn() },
                },
                {
                    provide: EpgArchiveCopyService,
                    useValue: { copy: jest.fn() },
                },
                {
                    provide: ActivatedRoute,
                    useValue: {
                        snapshot: {
                            data: {},
                            queryParamMap: convertToParamMap({}),
                        },
                        queryParamMap: of(convertToParamMap({})),
                    },
                },
                {
                    provide: Router,
                    useValue: {
                        events: new Subject().asObservable(),
                        navigate: jest.fn(),
                    },
                },
                { provide: XtreamStore, useValue: xtreamStore },
                {
                    provide: FavoritesService,
                    useValue: { getFavorites: jest.fn(() => of([])) },
                },
                {
                    provide: XtreamUrlService,
                    useValue: {
                        constructAutoLiveTsUrl: jest.fn(() => undefined),
                        resolveCatchupUrl: jest.fn(),
                    },
                },
                {
                    provide: XtreamFullEpgService,
                    useValue: { load: jest.fn(async () => []) },
                },
                {
                    provide: XtreamApiService,
                    useValue: { cancelSession: jest.fn() },
                },
                {
                    provide: EpgSourceSettingsService,
                    useValue: { revision: signal(0) },
                },
                {
                    provide: ParentalLockService,
                    useValue: {
                        version: signal(0),
                        active: signal(false),
                        isXtreamCategoryLocked: jest.fn(() => false),
                    },
                },
                {
                    provide: RuntimeCapabilitiesService,
                    useValue: {
                        isElectron: true,
                        supportsDownloads: true,
                        supportsProviderEpg: true,
                        supportsProviderCatchUp: true,
                        supportsRemoteControl: false,
                        supportsXtreamSqliteDataSource: false,
                        get supportsDvrRecording() {
                            return supportsDvr();
                        },
                    },
                },
                {
                    provide: SettingsStore,
                    useValue: {
                        openStreamOnDoubleClick: signal(false),
                        resolvedEpgViewMode: epgViewMode,
                        resolvedEpgOffsetMinutes: epgOffsetMinutes,
                        recordingFolder,
                        streamFormat,
                    },
                },
                {
                    provide: PORTAL_PLAYER,
                    useValue: {
                        isEmbeddedPlayer: jest.fn(() => true),
                        openExternalPlayback: jest.fn(),
                    },
                },
                { provide: RecordingsService, useValue: recordingsService },
                { provide: NotificationService, useValue: notifications },
            ],
        })
            .overrideComponent(LiveStreamLayoutComponent, {
                remove: {
                    imports: [
                        EpgGuideComponent,
                        EpgListViewComponent,
                        EpgTimelineComponent,
                        GridListComponent,
                        PortalChannelsListComponent,
                        TranslatePipe,
                        WebPlayerViewComponent,
                    ],
                },
                add: {
                    imports: [
                        StubEpgTimelineComponent,
                        MockComponent(EpgGuideComponent),
                        StubGridListComponent,
                        StubPortalChannelsListComponent,
                        MockPipe(
                            TranslatePipe,
                            (value: string | null | undefined) => value ?? ''
                        ),
                        StubWebPlayerViewComponent,
                    ],
                },
            })
            .compileComponents();

        fixture = TestBed.createComponent(LiveStreamLayoutComponent);
        component = fixture.componentInstance;
        TestBed.inject(LiveLayoutSidebarStateService).setState(
            'portal',
            'expanded'
        );
    });

    afterEach(() => {
        fixture.destroy();
        jest.useRealTimers();
    });

    it('passes dvrAvailable and dvrContext to both timeline and list EPG views', () => {
        component.playLive(sampleChannel);
        fixture.detectChanges();

        const timeline = fixture.debugElement.query(
            By.directive(StubEpgTimelineComponent)
        );
        expect(timeline.componentInstance.dvrAvailable()).toBe(true);
        expect(timeline.componentInstance.dvrContext()).toEqual({
            playlistId: 'playlist-1',
            epgChannelId: 'xtream:playlist-1:101',
            sourceItemKey: undefined,
            channelName: 'Channel 101',
        });

        epgViewMode.set('list');
        supportsDvr.set(false);
        fixture.detectChanges();

        const list = fixture.debugElement.query(
            By.directive(StubEpgTimelineComponent)
        );
        expect(list.componentInstance.dvrAvailable()).toBe(false);
    });

    it('schedules and cancels Xtream DVR recordings from onProgramActivated', async () => {
        await component.onProgramActivated({
            type: 'schedule-dvr',
            program: futureProgram,
        });

        expect(recordingsService.scheduleDvrRecording).toHaveBeenCalledWith({
            scheduledStart: '2026-12-09T13:00:00.000Z',
            scheduledStop: '2026-12-09T14:00:00.000Z',
            directory: '/dvr/synthetic',
            metadata: {
                channelName: 'Channel 101',
                channelLogoUrl: 'channel-101.png',
                playlistId: 'playlist-1',
                playlistName: 'Synthetic Xtream',
                sourceType: 'xtream',
                epgChannelId: 'xtream:playlist-1:101',
                currentProgram: {
                    title: 'Synthetic Future Show',
                    description: 'Upcoming show',
                    start: futureProgram.start,
                    stop: futureProgram.stop,
                },
            },
            source: {
                sourceType: 'xtream',
                playlistId: 'playlist-1',
                xtreamId: 101,
                streamFormat: 'auto',
            },
            headers: {
                'User-Agent': 'SyntheticAgent/2.0',
                Origin: 'https://origin.example.test',
                Referer: 'https://ref.example.test',
            },
        });
        expect(notifications.success).toHaveBeenCalledWith(
            'EPG.PROGRAM_DIALOG.SCHEDULED_SUCCESS'
        );

        recordingsService.scheduleDvrRecording.mockResolvedValueOnce({
            success: false,
            errorCode: DVR_ERROR_CODES.INVALID_RECORDING_FOLDER,
        });
        await component.onProgramActivated({
            type: 'schedule-dvr',
            program: futureProgram,
        });
        expect(notifications.error).toHaveBeenCalledWith(
            'RECORDINGS.ERRORS.DVR_INVALID_RECORDING_FOLDER'
        );

        await component.onProgramActivated({
            type: 'cancel-dvr',
            program: futureProgram,
            recordingId: 33,
        });
        expect(recordingsService.stopRecording).toHaveBeenCalledWith(33);
    });

    it('exposes EpgGuideDvr on XtreamEpgGuideSourceService', async () => {
        const guideSource = fixture.debugElement.injector.get(
            XtreamEpgGuideSourceService
        );
        guideSource.open();
        const [guideChannel] = guideSource.channels();
        expect(guideChannel).toBeDefined();

        expect(guideSource.dvr.canSchedule(guideChannel, futureProgram)).toBe(
            true
        );
        expect(
            guideSource.dvr.findRecordingId(guideChannel, futureProgram)
        ).toBeNull();
        scheduledRecordings.set([
            {
                id: 33,
                status: 'scheduled',
                recorderKind: 'dvr-scheduled',
                playlistId: 'playlist-1',
                epgChannelId: 'xtream:playlist-1:101',
                channelName: 'Channel 101',
                scheduledStart: '2026-12-09T13:00:00.000Z',
                scheduledStop: '2026-12-09T14:00:00.000Z',
            },
        ]);
        expect(
            guideSource.dvr.findRecordingId(guideChannel, futureProgram)
        ).toBe(33);

        await guideSource.dvr.schedule(guideChannel, futureProgram);
        expect(recordingsService.scheduleDvrRecording).toHaveBeenCalledWith(
            expect.objectContaining({
                source: {
                    sourceType: 'xtream',
                    playlistId: 'playlist-1',
                    xtreamId: 101,
                    streamFormat: 'auto',
                },
            })
        );

        await guideSource.dvr.cancel(33);
        expect(recordingsService.stopRecording).toHaveBeenCalledWith(33);
        guideSource.close();
    });
});
