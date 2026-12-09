import { EventEmitter, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { MatSnackBar } from '@angular/material/snack-bar';
import { By } from '@angular/platform-browser';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { EpgRuntimeBridgeService } from '@iptvnator/epg/data-access';
import { PortalEmptyStateComponent } from '@iptvnator/portal/shared/ui';
import { PORTAL_PLAYER } from '@iptvnator/portal/shared/util';
import { StalkerStore } from '@iptvnator/portal/stalker/data-access';
import {
    ParentalLockService,
    PlaylistsService,
    RecordingsService,
    RuntimeCapabilitiesService,
    SettingsStore,
} from '@iptvnator/services';
import { NotificationService } from '@iptvnator/services/notifications';
import type {
    ElectronBridgeApi,
    EpgProgram,
    PlaylistMeta,
} from '@iptvnator/shared/interfaces';
import { ChannelListItemComponent, ResizableDirective } from '@iptvnator/ui/components';
import { EpgListViewComponent, EpgTimelineComponent } from '@iptvnator/ui/epg';
import { AudioPlayerComponent, WebPlayerViewComponent } from '@iptvnator/ui/playback';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { MockPipe } from 'ng-mocks';
import { of } from 'rxjs';
import { StalkerLiveStreamLayoutComponent } from './stalker-live-stream-layout.component';
import {
    liveCategoriesPopoverProvider,
    StubAudioPlayerComponent,
    StubChannelListItemComponent,
    StubEpgTimelineComponent,
    StubPortalEmptyStateComponent,
    StubResizableDirective,
    StubWebPlayerViewComponent,
} from './stalker-live-stream-layout.spec-stubs';

function buildProgram(title: string): EpgProgram {
    return {
        start: '2026-12-09T20:00:00.000Z',
        stop: '2026-12-09T21:00:00.000Z',
        channel: '10001',
        title,
        desc: `${title} description`,
        category: null,
    };
}

describe('StalkerLiveStreamLayoutComponent DVR wiring', () => {
    let fixture: ComponentFixture<StalkerLiveStreamLayoutComponent>;
    let component: StalkerLiveStreamLayoutComponent;

    const playlist = signal<PlaylistMeta | undefined>({
        _id: 'stalker-pl-1',
        title: 'Synthetic Stalker',
        count: 2,
        importDate: '2026-01-01T00:00:00.000Z',
        lastUsage: '2026-01-01T00:00:00.000Z',
        autoRefresh: false,
        userAgent: 'SyntheticAgent/1.0',
        origin: 'http://portal.example',
        referrer: 'http://portal.example/c/',
    });
    const selectedContentType = signal<'itv' | 'radio'>('itv');
    const selectedCategoryId = signal<string | null>('1001');
    const itvChannels = signal([
        {
            id: '10001',
            cmd: 'ffmpeg http://stream.example/live/10001.ts',
            name: 'Alpha TV',
            o_name: 'Alpha TV',
            logo: 'http://portal.example/alpha.png',
            use_http_tmp_link: 1,
            use_load_balancing: 0,
        },
        {
            id: '10002',
            cmd: '',
            name: 'No Cmd TV',
            o_name: 'No Cmd TV',
            logo: '',
        },
    ]);
    const selectedItem = signal<(typeof itvChannels extends () => (infer T)[] ? T : never) | null>(
        itvChannels()[0]
    );
    const selectedItvId = signal<string | undefined>('10001');
    const selectedItvEpgPrograms = signal<EpgProgram[]>([
        buildProgram('Future Synthetic News'),
    ]);

    const supportsDvr = signal(true);
    const recordingsService = {
        supportsDvr,
        recordings: signal([]),
        activeRecordings: signal([]),
        scheduledRecordings: signal([]),
        scheduleDvrRecording: jest
            .fn()
            .mockResolvedValue({ success: true, id: 55 }),
        stopRecording: jest.fn().mockResolvedValue({ success: true }),
        updatePrograms: jest.fn().mockResolvedValue({ success: true }),
    };
    const notifications = {
        success: jest.fn(),
        info: jest.fn(),
        error: jest.fn(),
    };
    const settingsStore = {
        openStreamOnDoubleClick: signal(false),
        resolvedEpgViewMode: signal<'timeline' | 'list'>('timeline'),
        resolvedEpgOffsetMinutes: signal(0),
        recordingFolder: signal('/synthetic/dvr'),
    };
    const originalElectron = window.electron;

    beforeEach(async () => {
        window.electron = {
            platform: 'linux',
            setUserAgent: jest.fn().mockResolvedValue(true),
            updateRemoteControlStatus: jest.fn(),
            onChannelChange: jest.fn(() => jest.fn()),
            onRemoteControlCommand: jest.fn(() => jest.fn()),
        } as unknown as ElectronBridgeApi;

        supportsDvr.set(true);
        settingsStore.resolvedEpgViewMode.set('timeline');
        settingsStore.resolvedEpgOffsetMinutes.set(0);
        settingsStore.recordingFolder.set('/synthetic/dvr');
        selectedContentType.set('itv');
        selectedItem.set(itvChannels()[0]);
        selectedItvId.set('10001');
        recordingsService.scheduleDvrRecording.mockClear();
        recordingsService.stopRecording.mockClear();
        notifications.success.mockClear();
        notifications.info.mockClear();
        notifications.error.mockClear();

        const stalkerStore = {
            getSelectedCategoryLabel: signal({ name: 'News', labelKey: null }),
            itvChannels,
            radioChannels: signal([]),
            searchPhrase: signal(''),
            hasMoreChannels: signal(false),
            itvFullListActive: signal(false),
            itvFullListLoading: signal(false),
            itvFullListProgress: signal(null),
            itvFullChannelList: signal([]),
            itvSelectedCategoryFromCache: signal(false),
            isPaginatedContentLoading: signal(false),
            preloadItvChannels: jest.fn(),
            refreshItvChannels: jest.fn().mockResolvedValue(undefined),
            selectedItvId,
            currentPlaylist: playlist,
            selectedItvEpgPrograms,
            bulkItvEpgByChannel: signal({}),
            bulkItvEpgLoaded: signal(true),
            bulkItvEpgPlaylistId: signal('stalker-pl-1'),
            bulkItvEpgPeriodHours: signal(168),
            isLoadingBulkItvEpg: signal(false),
            selectedCategoryId,
            selectedItem,
            selectedContentType,
            page: signal(0),
            setItvChannels: jest.fn(),
            setRadioChannels: jest.fn(),
            setPage: jest.fn(),
            setSelectedItem: jest.fn(),
            resolveItvPlayback: jest.fn().mockResolvedValue({
                streamUrl: 'http://stream.example/live/10001.m3u8',
            }),
            resolveRadioPlayback: jest.fn(),
            fetchChannelEpg: jest.fn().mockResolvedValue([]),
            ensureBulkItvEpg: jest.fn().mockResolvedValue(undefined),
            applyMappedItvEpg: jest.fn().mockResolvedValue(undefined),
            hasItvEpgMappingOverride: jest.fn(() => false),
            clearBulkItvEpgCache: jest.fn(),
            addToFavorites: jest.fn(),
            removeFromFavorites: jest.fn(),
        };

        await TestBed.configureTestingModule({
            imports: [StalkerLiveStreamLayoutComponent, NoopAnimationsModule],
            providers: [
                { provide: StalkerStore, useValue: stalkerStore },
                liveCategoriesPopoverProvider,
                {
                    provide: RuntimeCapabilitiesService,
                    useValue: {
                        supportsProviderEpg: true,
                        isElectron: true,
                        supportsEpgMapping: false,
                        get supportsDvrRecording() {
                            return supportsDvr();
                        },
                    },
                },
                {
                    provide: PlaylistsService,
                    useValue: { getPortalFavorites: jest.fn(() => of([])) },
                },
                { provide: SettingsStore, useValue: settingsStore },
                { provide: RecordingsService, useValue: recordingsService },
                { provide: NotificationService, useValue: notifications },
                {
                    provide: ParentalLockService,
                    useValue: { version: signal(0), active: signal(false) },
                },
                {
                    provide: PORTAL_PLAYER,
                    useValue: {
                        isEmbeddedPlayer: () => true,
                        openResolvedPlayback: jest.fn(),
                        openExternalPlayback: jest.fn(),
                    },
                },
                {
                    provide: TranslateService,
                    useValue: {
                        instant: jest.fn((value: string) => value),
                        get: jest.fn((value: string) => of(value)),
                        stream: jest.fn((value: string) => of(value)),
                        onTranslationChange: new EventEmitter(),
                        onLangChange: new EventEmitter(),
                        onDefaultLangChange: new EventEmitter(),
                    },
                },
                { provide: MatSnackBar, useValue: { open: jest.fn() } },
                { provide: MatDialog, useValue: { open: jest.fn() } },
                {
                    provide: EpgRuntimeBridgeService,
                    useValue: {
                        getEpgMapping: jest.fn().mockResolvedValue(null),
                    },
                },
            ],
        })
            .overrideComponent(StalkerLiveStreamLayoutComponent, {
                remove: {
                    imports: [
                        ChannelListItemComponent,
                        AudioPlayerComponent,
                        EpgListViewComponent,
                        EpgTimelineComponent,
                        PortalEmptyStateComponent,
                        ResizableDirective,
                        TranslatePipe,
                        WebPlayerViewComponent,
                    ],
                },
                add: {
                    imports: [
                        StubChannelListItemComponent,
                        StubAudioPlayerComponent,
                        StubEpgTimelineComponent,
                        StubPortalEmptyStateComponent,
                        StubResizableDirective,
                        MockPipe(
                            TranslatePipe,
                            (value: string | null | undefined) => value ?? ''
                        ),
                        StubWebPlayerViewComponent,
                    ],
                },
            })
            .compileComponents();

        fixture = TestBed.createComponent(StalkerLiveStreamLayoutComponent);
        component = fixture.componentInstance;
        fixture.detectChanges();
    });

    afterEach(() => {
        fixture?.destroy();
        window.electron = originalElectron;
    });

    it('passes dvrAvailable and dvrContext to app-epg-timeline and handles schedule/cancel events', async () => {
        const timeline = fixture.debugElement.query(
            By.directive(StubEpgTimelineComponent)
        ).componentInstance as StubEpgTimelineComponent;

        expect(timeline.dvrAvailable()).toBe(true);
        expect(timeline.dvrContext()).toEqual({
            playlistId: 'stalker-pl-1',
            epgChannelId: 'stalker:stalker-pl-1:10001',
            sourceItemKey: undefined,
            channelName: 'Alpha TV',
        });
        expect(
            fixture.nativeElement.querySelector('app-epg-guide')
        ).toBeNull();

        const program = buildProgram('Future Synthetic News');
        timeline.programActivated.emit({ program, type: 'schedule-dvr' });
        await Promise.resolve();

        expect(recordingsService.scheduleDvrRecording).toHaveBeenCalledWith(
            expect.objectContaining({
                scheduledStart: '2026-12-09T20:00:00.000Z',
                scheduledStop: '2026-12-09T21:00:00.000Z',
                directory: '/synthetic/dvr',
                source: {
                    sourceType: 'stalker',
                    playlistId: 'stalker-pl-1',
                    channelId: '10001',
                    cmd: 'ffmpeg http://stream.example/live/10001.ts',
                    useHttpTmpLink: 1,
                    useLoadBalancing: 0,
                },
            })
        );
        expect(notifications.success).toHaveBeenCalledWith(
            'EPG.PROGRAM_DIALOG.SCHEDULED_SUCCESS'
        );

        timeline.programActivated.emit({
            program,
            type: 'cancel-dvr',
            recordingId: 55,
        });
        await Promise.resolve();

        expect(recordingsService.stopRecording).toHaveBeenCalledWith(55);
    });

    it('wires dvrAvailable, dvrContext, and programActivated on app-epg-list-view', async () => {
        settingsStore.resolvedEpgViewMode.set('list');
        fixture.detectChanges();

        expect(
            fixture.nativeElement.querySelector('app-epg-list-view')
        ).not.toBeNull();
        const listView = fixture.debugElement.query(
            By.directive(StubEpgTimelineComponent)
        ).componentInstance as StubEpgTimelineComponent;

        expect(listView.dvrAvailable()).toBe(true);
        expect(listView.dvrContext()?.epgChannelId).toBe(
            'stalker:stalker-pl-1:10001'
        );

        const program = buildProgram('List View Programme');
        listView.programActivated.emit({ program, type: 'schedule-dvr' });
        await Promise.resolve();

        expect(recordingsService.scheduleDvrRecording).toHaveBeenCalledTimes(1);

        listView.programActivated.emit({
            program,
            type: 'cancel-dvr',
            recordingId: 77,
        });
        await Promise.resolve();

        expect(recordingsService.stopRecording).toHaveBeenCalledWith(77);
    });

    it('disables dvrAvailable in radio mode, when cmd is missing, or when DVR is unsupported', () => {
        expect(component.dvrAvailable()).toBe(true);

        selectedItem.set(itvChannels()[1]);
        fixture.detectChanges();
        expect(component.dvrAvailable()).toBe(false);
        expect(component.dvrContext()).toBeNull();

        selectedItem.set(itvChannels()[0]);
        selectedContentType.set('radio');
        fixture.detectChanges();
        expect(component.dvrAvailable()).toBe(false);
        expect(component.dvrContext()).toBeNull();

        selectedContentType.set('itv');
        supportsDvr.set(false);
        fixture.detectChanges();
        expect(component.dvrAvailable()).toBe(false);
    });
});
