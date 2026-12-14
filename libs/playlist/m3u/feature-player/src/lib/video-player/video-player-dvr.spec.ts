import { NO_ERRORS_SCHEMA, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { ActivatedRoute, Router } from '@angular/router';
import { Store } from '@ngrx/store';
import { StorageMap } from '@ngx-pwa/local-storage';
import { TranslatePipe } from '@ngx-translate/core';
import { MockPipe } from 'ng-mocks';
import { of } from 'rxjs';
import { EpgService } from '@iptvnator/epg/data-access';
import { PlaylistContextFacade } from '@iptvnator/playlist/shared/util';
import { PORTAL_EXTERNAL_PLAYBACK } from '@iptvnator/portal/shared/util';
import {
    DataService,
    PlaylistsService,
    RecordingsService,
    RuntimeCapabilitiesService,
    SettingsStore,
    TmdbEnrichmentService,
} from '@iptvnator/services';
import { NotificationService } from '@iptvnator/services/notifications';
import {
    Channel,
    EpgProgram,
    PlaylistMeta,
    Settings,
    VideoPlayer,
} from '@iptvnator/shared/interfaces';
import { selectActivePlaylist } from '@iptvnator/m3u-state';
import type { VideoPlayerComponent as VideoPlayerComponentInstance } from './video-player.component';
import {
    activeChannel,
    dataServiceMock,
    epgPrograms$,
    epgServiceMock,
    epgUrlSetting,
    epgViewMode,
    externalSession,
    player,
    playlistId,
    playlistsServiceMock,
    routerMock,
    sampleChannel,
    showCaptions,
    storeMock,
    stripCountryPrefix,
    syncStoreState,
    translateServiceProvider,
} from './video-player.spec-harness';
import {
    StubAudioPlayerComponent,
    StubChannelListLoadingStateComponent,
    StubEpgGuideComponent,
    StubEpgGuideNowPlayingComponent,
    StubEpgTimelineComponent,
    StubPortalEmptyStateComponent,
    StubResizableDirective,
    StubSidebarComponent,
    StubWebPlayerViewComponent,
} from './video-player.spec-stubs';
import { AsyncPipe } from '@angular/common';

jest.unstable_mockModule('video.js', () => ({
    default: jest.fn(),
}));
jest.unstable_mockModule('videojs-contrib-quality-levels', () => ({}));
jest.unstable_mockModule('videojs-quality-selector-hls', () => ({}));

describe('VideoPlayerComponent — DVR EPG wiring', () => {
    let VideoPlayerComponent: typeof import('./video-player.component').VideoPlayerComponent;
    let fixture: ComponentFixture<VideoPlayerComponentInstance>;
    let component: VideoPlayerComponentInstance;

    const supportsDvr = signal(true);
    const activePlaylistMeta = signal<PlaylistMeta | null>({
        _id: 'playlist-1',
        title: 'Synthetic Playlist',
        userAgent: 'PlaylistAgent/1.0',
    } as PlaylistMeta);
    const scheduleDvrRecording = jest.fn();
    const stopRecording = jest.fn();
    const notifications = {
        success: jest.fn(),
        info: jest.fn(),
        error: jest.fn(),
    };

    const futureProgram: EpgProgram = {
        start: '2026-12-10T18:00:00.000Z',
        stop: '2026-12-10T19:00:00.000Z',
        startTimestamp: Math.floor(Date.UTC(2026, 11, 10, 18, 0, 0) / 1000),
        stopTimestamp: Math.floor(Date.UTC(2026, 11, 10, 19, 0, 0) / 1000),
        channel: 'sample-tvg-id',
        title: 'Evening Show',
        desc: 'Live broadcast',
        category: null,
    };

    beforeAll(async () => {
        ({ VideoPlayerComponent } = await import('./video-player.component'));
    });

    beforeEach(async () => {
        supportsDvr.set(true);
        epgViewMode.set('timeline');
        playlistId.set('playlist-1');
        player.set(VideoPlayer.VideoJs);
        epgPrograms$.next([]);
        syncStoreState(sampleChannel);
        scheduleDvrRecording.mockReset().mockResolvedValue({ success: true, id: 9 });
        stopRecording.mockReset().mockResolvedValue({ success: true });
        notifications.success.mockReset();
        notifications.info.mockReset();
        notifications.error.mockReset();
        storeMock.dispatch.mockClear();

        const dvrStoreMock = {
            dispatch: storeMock.dispatch,
            select: storeMock.select,
            selectSignal: jest.fn((selector: unknown) =>
                selector === selectActivePlaylist
                    ? activePlaylistMeta
                    : storeMock.selectSignal(selector)
            ),
        };

        await TestBed.configureTestingModule({
            imports: [VideoPlayerComponent],
            schemas: [NO_ERRORS_SCHEMA],
            providers: [
                {
                    provide: ActivatedRoute,
                    useValue: {
                        params: of({ id: playlistId(), view: 'all' }),
                        queryParams: of({}),
                        snapshot: { queryParams: {} },
                    },
                },
                { provide: Router, useValue: routerMock },
                { provide: Store, useValue: dvrStoreMock },
                translateServiceProvider,
                { provide: DataService, useValue: dataServiceMock },
                {
                    provide: RuntimeCapabilitiesService,
                    useValue: {
                        supportsEpg: true,
                        isElectron: true,
                        supportsRemoteControl: false,
                        supportsDvrRecording: true,
                    },
                },
                {
                    provide: RecordingsService,
                    useValue: {
                        supportsDvr,
                        scheduleDvrRecording,
                        stopRecording,
                        findActiveRecordingForChannel: jest.fn(),
                        findScheduledRecordingId: jest.fn(),
                        updatePrograms: jest.fn(),
                    },
                },
                { provide: NotificationService, useValue: notifications },
                { provide: PlaylistsService, useValue: playlistsServiceMock },
                { provide: EpgService, useValue: epgServiceMock },
                {
                    provide: PlaylistContextFacade,
                    useValue: { resolvedPlaylistId: playlistId },
                },
                {
                    provide: TmdbEnrichmentService,
                    useValue: { isEnabled: () => false },
                },
                {
                    provide: SettingsStore,
                    useValue: {
                        player,
                        showCaptions,
                        stripCountryPrefix,
                        m3uVodDetails: signal(true),
                        resolvedEpgViewMode: epgViewMode,
                        resolvedEpgOffsetMinutes: signal(0),
                        epgUrl: epgUrlSetting,
                        getRecordingFolder: () => '/tmp/dvr',
                    },
                },
                {
                    provide: StorageMap,
                    useValue: {
                        get: jest.fn(() =>
                            of({ player: player() } as Partial<Settings>)
                        ),
                    },
                },
                {
                    provide: PORTAL_EXTERNAL_PLAYBACK,
                    useValue: { activeSession: externalSession },
                },
            ],
        })
            .overrideComponent(VideoPlayerComponent, {
                set: {
                    imports: [
                        AsyncPipe,
                        StubAudioPlayerComponent,
                        StubChannelListLoadingStateComponent,
                        StubEpgGuideComponent,
                        StubEpgGuideNowPlayingComponent,
                        StubEpgTimelineComponent,
                        StubPortalEmptyStateComponent,
                        StubResizableDirective,
                        StubSidebarComponent,
                        StubWebPlayerViewComponent,
                        MockPipe(
                            TranslatePipe,
                            (value: string | null | undefined) => value ?? ''
                        ),
                    ],
                },
            })
            .compileComponents();

        fixture = TestBed.createComponent(VideoPlayerComponent);
        component = fixture.componentInstance;
        fixture.detectChanges();
    });

    afterEach(() => {
        fixture?.destroy();
    });

    it('passes dvrAvailable and dvrContext to both timeline and list EPG views and disables for radio', () => {
        const timelineStub = fixture.debugElement.query(
            By.directive(StubEpgTimelineComponent)
        ).componentInstance as StubEpgTimelineComponent;

        expect(timelineStub.dvrAvailable()).toBe(true);
        expect(timelineStub.dvrContext()).toEqual({
            playlistId: 'playlist-1',
            epgChannelId: 'sample-tvg-id',
            sourceItemKey: 'channel-1',
            channelName: 'Sample TV',
        });

        epgViewMode.set('list');
        fixture.detectChanges();
        const listStub = fixture.debugElement.query(
            By.directive(StubEpgTimelineComponent)
        ).componentInstance as StubEpgTimelineComponent;
        expect(listStub.dvrAvailable()).toBe(true);
        expect(listStub.dvrContext()).toEqual({
            playlistId: 'playlist-1',
            epgChannelId: 'sample-tvg-id',
            sourceItemKey: 'channel-1',
            channelName: 'Sample TV',
        });

        activeChannel.set({ ...sampleChannel, radio: 'true' } as Channel);
        fixture.detectChanges();
        expect(component.dvrAvailable()).toBe(false);
        expect(component.dvrContext()).toBeNull();

        activeChannel.set(sampleChannel);
        supportsDvr.set(false);
        fixture.detectChanges();
        expect(component.dvrAvailable()).toBe(false);
        expect(component.dvrContext()).toBeNull();
    });

    it('handles schedule-dvr and cancel-dvr activations without dispatching playback', async () => {
        storeMock.dispatch.mockClear();

        component.onTimelineProgramActivated({
            type: 'schedule-dvr',
            program: futureProgram,
        });
        await fixture.whenStable();

        expect(scheduleDvrRecording).toHaveBeenCalledWith(
            expect.objectContaining({
                scheduledStart: '2026-12-10T18:00:00.000Z',
                scheduledStop: '2026-12-10T19:00:00.000Z',
                directory: '/tmp/dvr',
                source: {
                    sourceType: 'm3u',
                    playlistId: 'playlist-1',
                    channelId: 'channel-1',
                    streamUrl: 'http://localhost/live.m3u8',
                },
                userAgent: 'PlaylistAgent/1.0',
            })
        );
        expect(notifications.success).toHaveBeenCalledWith(
            'EPG.PROGRAM_DIALOG.SCHEDULED_SUCCESS'
        );
        expect(storeMock.dispatch).not.toHaveBeenCalled();

        component.onTimelineProgramActivated({
            type: 'cancel-dvr',
            program: futureProgram,
            recordingId: 9,
        });
        await fixture.whenStable();

        expect(stopRecording).toHaveBeenCalledWith(9);
        expect(storeMock.dispatch).not.toHaveBeenCalled();
    });
});
