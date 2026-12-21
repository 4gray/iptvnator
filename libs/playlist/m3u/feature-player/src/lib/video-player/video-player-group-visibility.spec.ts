import { NO_ERRORS_SCHEMA, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router } from '@angular/router';
import { Store } from '@ngrx/store';
import { StorageMap } from '@ngx-pwa/local-storage';
import { of } from 'rxjs';
import { EpgService } from '@iptvnator/epg/data-access';
import { ChannelActions, selectActivePlaylist } from '@iptvnator/m3u-state';
import { PlaylistContextFacade } from '@iptvnator/playlist/shared/util';
import { PORTAL_EXTERNAL_PLAYBACK } from '@iptvnator/portal/shared/util';
import {
    DataService,
    ParentalLockService,
    PlaylistsService,
    RuntimeCapabilitiesService,
    SettingsStore,
} from '@iptvnator/services';
import { TmdbEnrichmentService } from '@iptvnator/shared/tmdb-runtime';
import {
    Channel,
    PlaylistMeta,
    Settings,
    VideoPlayer,
} from '@iptvnator/shared/interfaces';
import type { VideoPlayerComponent as VideoPlayerComponentInstance } from './video-player.component';
import {
    activeChannel,
    activeChannel$,
    channels,
    channels$,
    dataServiceMock,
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
    translateServiceProvider,
} from './video-player.spec-harness';

jest.unstable_mockModule('video.js', () => ({
    default: jest.fn(),
}));
jest.unstable_mockModule('videojs-contrib-quality-levels', () => ({}));
jest.unstable_mockModule('videojs-quality-selector-hls', () => ({}));

function makeChannelInGroup(id: string, groupTitle: string): Channel {
    return {
        ...sampleChannel,
        id,
        name: `Channel ${id}`,
        url: `http://localhost/${id}.m3u8`,
        group: { title: groupTitle },
        tvg: {
            id: `${id}.tv`,
            name: `Channel ${id}`,
            logo: '',
        },
    } as Channel;
}

describe('VideoPlayerComponent — hidden & locked group visibility', () => {
    let VideoPlayerComponent: typeof import('./video-player.component').VideoPlayerComponent;
    let fixture: ComponentFixture<VideoPlayerComponentInstance>;
    let component: VideoPlayerComponentInstance;

    const activePlaylistMeta = signal<PlaylistMeta | null>({
        _id: 'playlist-1',
        title: 'Test M3U',
        autoRefresh: false,
        count: 0,
        importDate: '2026-04-11T00:00:00.000Z',
        hiddenGroupTitles: [],
    } as PlaylistMeta);

    const lockVersion = signal(0);
    const withholdsEverything = signal(false);
    const lockedGroups = signal(new Set<string>());
    let runtimeCapabilities: {
        supportsEpg: boolean;
        isElectron: boolean;
        supportsRemoteControl: boolean;
    };

    const newsChannel = makeChannelInGroup('news-1', 'News');
    const hiddenChannel = makeChannelInGroup('hidden-1', 'Trash');
    const lockedChannel = makeChannelInGroup('adult-1', 'Adult');
    const sportsChannel = makeChannelInGroup('sports-1', 'Sports');

    beforeAll(async () => {
        ({ VideoPlayerComponent } = await import('./video-player.component'));
    });

    beforeEach(async () => {
        playlistId.set('playlist-1');
        activePlaylistMeta.set({
            _id: 'playlist-1',
            title: 'Test M3U',
            autoRefresh: false,
            count: 0,
            importDate: '2026-04-11T00:00:00.000Z',
            hiddenGroupTitles: ['Trash'],
        } as PlaylistMeta);
        lockVersion.set(0);
        withholdsEverything.set(false);
        lockedGroups.set(new Set(['Adult']));
        player.set(VideoPlayer.VideoJs);
        showCaptions.set(false);
        stripCountryPrefix.set(false);
        externalSession.set(null);
        runtimeCapabilities = {
            supportsEpg: true,
            isElectron: false,
            supportsRemoteControl: false,
        };

        const catalog = [
            newsChannel,
            hiddenChannel,
            lockedChannel,
            sportsChannel,
        ];
        channels.set(catalog);
        channels$.next(catalog);
        activeChannel.set(newsChannel);
        activeChannel$.next(newsChannel);
        storeMock.dispatch.mockClear();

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
                {
                    provide: Store,
                    useValue: {
                        dispatch: storeMock.dispatch,
                        select: storeMock.select,
                        selectSignal: (selector: unknown) =>
                            selector === selectActivePlaylist
                                ? activePlaylistMeta
                                : storeMock.selectSignal(selector),
                    },
                },
                translateServiceProvider,
                { provide: DataService, useValue: dataServiceMock },
                {
                    provide: RuntimeCapabilitiesService,
                    useValue: runtimeCapabilities,
                },
                { provide: PlaylistsService, useValue: playlistsServiceMock },
                { provide: EpgService, useValue: epgServiceMock },
                {
                    provide: PlaylistContextFacade,
                    useValue: { resolvedPlaylistId: playlistId },
                },
                {
                    provide: ParentalLockService,
                    useValue: {
                        version: lockVersion,
                        // Read by the mini player, which the page consults.
                        active: () => false,
                        withholdsEverything,
                        isM3uGroupLocked: (_id: string, title: string) =>
                            lockedGroups().has(title),
                    },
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
                    imports: [],
                    template:
                        '<ng-template #fullscreenChannelPanel></ng-template>',
                },
            })
            .compileComponents();

        fixture = TestBed.createComponent(VideoPlayerComponent);
        component = fixture.componentInstance;
        fixture.detectChanges();
        storeMock.dispatch.mockClear();
    });

    afterEach(() => {
        fixture?.destroy();
    });

    it('excludes hidden and parental-locked groups from guideChannels and reacts to unlock', () => {
        expect(component.guideChannels()).toEqual([newsChannel, sportsChannel]);

        // Unlocking updates guideChannels via parentalLock.version()
        lockedGroups.set(new Set());
        lockVersion.update((v) => v + 1);
        expect(component.guideChannels()).toEqual([
            newsChannel,
            lockedChannel,
            sportsChannel,
        ]);

        // Fail-closed storage state withholds every group from the guide
        withholdsEverything.set(true);
        lockVersion.update((v) => v + 1);
        expect(component.guideChannels()).toEqual([]);

        withholdsEverything.set(false);
        activePlaylistMeta.update((meta) => ({
            ...meta!,
            hiddenGroupTitles: [],
        }));
        expect(component.guideChannels()).toEqual([
            newsChannel,
            hiddenChannel,
            lockedChannel,
            sportsChannel,
        ]);
    });

    it('keeps hidden and locked groups out of the fullscreen panel timeline', () => {
        const names = () =>
            component.panelTimeline.rows().map((row) => row.name);
        expect(names()).toEqual([newsChannel.name, sportsChannel.name]);

        lockedGroups.set(new Set());
        lockVersion.update((v) => v + 1);
        expect(names()).toEqual([
            newsChannel.name,
            lockedChannel.name,
            sportsChannel.name,
        ]);

        withholdsEverything.set(true);
        lockVersion.update((v) => v + 1);
        expect(names()).toEqual([]);
    });

    it('skips hidden and locked groups when zapping via PageUp/PageDown or remote', () => {
        component.handleRemoteChannelChange('down');
        expect(storeMock.dispatch).toHaveBeenCalledWith(
            ChannelActions.setActiveChannel({
                channel: sportsChannel,
                startPlayback: true,
            })
        );

        storeMock.dispatch.mockClear();
        activeChannel.set(sportsChannel);
        activeChannel$.next(sportsChannel);
        component.handleRemoteChannelChange('up');
        expect(storeMock.dispatch).toHaveBeenCalledWith(
            ChannelActions.setActiveChannel({
                channel: newsChannel,
                startPlayback: true,
            })
        );

        // If playback started from Favorites/Recent on a hidden group, zapping recovers to visible channels
        storeMock.dispatch.mockClear();
        activeChannel.set(hiddenChannel);
        activeChannel$.next(hiddenChannel);
        component.handleRemoteChannelChange('down');
        expect(storeMock.dispatch).toHaveBeenCalledWith(
            ChannelActions.setActiveChannel({
                channel: newsChannel,
                startPlayback: true,
            })
        );
    });

    it('aligns 1-based numeric zapping with visible channels and updates on unlock', () => {
        // Catalog is [newsChannel, hiddenChannel, lockedChannel, sportsChannel].
        // Displayed visible rows are 1: newsChannel, 2: sportsChannel.
        component.switchToChannelByNumber(1);
        expect(storeMock.dispatch).toHaveBeenLastCalledWith(
            ChannelActions.setActiveChannel({
                channel: newsChannel,
                startPlayback: true,
            })
        );

        component.switchToChannelByNumber(2);
        expect(storeMock.dispatch).toHaveBeenLastCalledWith(
            ChannelActions.setActiveChannel({
                channel: sportsChannel,
                startPlayback: true,
            })
        );

        storeMock.dispatch.mockClear();
        component.switchToChannelByNumber(3);
        expect(storeMock.dispatch).not.toHaveBeenCalled();

        // After unlocking 'Adult', visible rows become 1: news, 2: locked, 3: sports.
        lockedGroups.set(new Set());
        lockVersion.update((v) => v + 1);

        component.switchToChannelByNumber(2);
        expect(storeMock.dispatch).toHaveBeenLastCalledWith(
            ChannelActions.setActiveChannel({
                channel: lockedChannel,
                startPlayback: true,
            })
        );

        component.switchToChannelByNumber(3);
        expect(storeMock.dispatch).toHaveBeenLastCalledWith(
            ChannelActions.setActiveChannel({
                channel: sportsChannel,
                startPlayback: true,
            })
        );
    });

    it('re-publishes remote channelNumber when hidden or locked groups change', async () => {
        const updateRemoteControlStatus = jest.fn();
        const prevElectron = (window as unknown as Record<string, unknown>)[
            'electron'
        ];
        (window as unknown as Record<string, unknown>)['electron'] = {
            updateRemoteControlStatus,
        };
        runtimeCapabilities.supportsRemoteControl = true;

        try {
            activeChannel.set(sportsChannel);
            activeChannel$.next(sportsChannel);
            await fixture.whenStable();

            expect(updateRemoteControlStatus).toHaveBeenLastCalledWith(
                expect.objectContaining({
                    channelName: sportsChannel.name,
                    channelNumber: 2,
                })
            );

            // Unlocking 'Adult' shifts sportsChannel from #2 to #3
            updateRemoteControlStatus.mockClear();
            lockedGroups.set(new Set());
            lockVersion.update((v) => v + 1);
            fixture.detectChanges();
            await fixture.whenStable();

            expect(updateRemoteControlStatus).toHaveBeenLastCalledWith(
                expect.objectContaining({
                    channelNumber: 3,
                })
            );

            // Unhiding 'Trash' shifts sportsChannel from #3 to #4
            updateRemoteControlStatus.mockClear();
            activePlaylistMeta.set({
                ...activePlaylistMeta()!,
                hiddenGroupTitles: [],
            });
            fixture.detectChanges();
            await fixture.whenStable();

            expect(updateRemoteControlStatus).toHaveBeenLastCalledWith(
                expect.objectContaining({
                    channelNumber: 4,
                })
            );
        } finally {
            (window as unknown as Record<string, unknown>)['electron'] =
                prevElectron;
        }
    });
});
