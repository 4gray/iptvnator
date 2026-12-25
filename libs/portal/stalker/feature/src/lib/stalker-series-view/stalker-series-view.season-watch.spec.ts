import { signal } from '@angular/core';
import { LazySnackBar } from '@iptvnator/services/lazy-snack-bar';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { TranslateService } from '@ngx-translate/core';
import {
    PORTAL_EXTERNAL_PLAYBACK,
    PORTAL_PLAYBACK_POSITIONS,
    PORTAL_PLAYER,
} from '@iptvnator/portal/shared/util';
import {
    StalkerEpisodeResolver,
    mapVodSeriesEpisodes,
    type StalkerMappedEpisode,
    type StalkerVodSource,
    type VodSeriesSeasonVm,
} from '@iptvnator/portal/stalker/data-access';
import { StalkerStore } from '@iptvnator/portal/stalker/data-access/store';
import type { PlaybackPositionData } from '@iptvnator/shared/interfaces';
import { PlaybackPositionRuntimeBridgeService } from '@iptvnator/services';
import { CrossPortalSimilarService } from '@iptvnator/services/cross-portal-similar';
import { DownloadsService } from '@iptvnator/services/downloads';
import { TmdbEnrichmentService } from '@iptvnator/shared/tmdb-runtime';
import { EMPTY, of } from 'rxjs';
import { setActivePersonalScope } from '@iptvnator/services/profiles';
import { StalkerCatalogFacadeService } from '../stalker-catalog-facade.service';
import { StalkerSeriesPositionPartialSaveError } from './stalker-series-position-compatibility';
import { StalkerSeriesViewComponent } from './stalker-series-view.component';

const PLAYLIST_ID = 'playlist-1';
const SERIES_A_ID = 100;
const SERIES_B_ID = 200;

function createVodItem(seriesId: number): StalkerVodSource {
    return {
        id: String(seriesId),
        is_series: '1',
        info: {
            name: `Series ${seriesId}`,
            description: 'Lazy series',
            movie_image: 'poster.jpg',
        },
    };
}

function createSeason(
    seriesId: number,
    episodes: VodSeriesSeasonVm['episodes'] = []
): VodSeriesSeasonVm {
    return {
        id: 'season-1',
        video_id: String(seriesId),
        name: 'Season 1',
        season_number: '1',
        episodes,
        isLoading: false,
        isExpanded: false,
    };
}

function createProviderEpisode(id = 'provider-episode-1', episodeNumber = 1) {
    return {
        id,
        series_number: episodeNumber,
        name: episodeNumber === 1 ? 'Pilot' : `Episode ${episodeNumber}`,
    };
}

function createPosition(
    overrides: Partial<PlaybackPositionData> = {}
): PlaybackPositionData {
    return {
        contentXtreamId: 0,
        contentType: 'episode',
        seriesXtreamId: SERIES_A_ID,
        seasonNumber: 1,
        episodeNumber: 1,
        positionSeconds: 40,
        durationSeconds: 100,
        playlistId: PLAYLIST_ID,
        ...overrides,
    };
}

describe('StalkerSeriesViewComponent season watched toggle', () => {
    afterEach(() => setActivePersonalScope('shared'));
    let fixture: ComponentFixture<StalkerSeriesViewComponent>;
    let repositoryRows: PlaybackPositionData[];
    let repositoryOrder: string[];
    const selectedItem = signal<StalkerVodSource | null>(
        createVodItem(SERIES_A_ID)
    );
    const currentPlaylist = signal<{ _id: string } | null>({
        _id: PLAYLIST_ID,
    });
    const vodSeriesSeasonsResource = signal<unknown[]>([]);
    const getSeriesPlaybackPositions = jest.fn();
    const savePlaybackPosition = jest.fn();
    const clearPlaybackPosition = jest.fn();
    const savePlaybackPositionOrThrow = jest.fn();
    const clearPlaybackPositionOrThrow = jest.fn();
    const refreshPositions = jest.fn();

    async function settle(): Promise<void> {
        for (let pass = 0; pass < 4; pass++) {
            fixture.detectChanges();
            await Promise.resolve();
        }
    }

    async function startWithTwoLoadedEpisodes(): Promise<[number, number]> {
        vodSeriesSeasonsResource.set([
            {
                id: 'season-1',
                video_id: String(SERIES_A_ID),
                name: 'Season 1',
                season_number: '1',
            },
        ]);
        await settle();
        fixture.componentInstance.vodSeriesSeasons.set([
            createSeason(SERIES_A_ID, [
                createProviderEpisode(),
                createProviderEpisode('provider-episode-2', 2),
            ]),
        ]);
        await settle();
        const [first, second] = fixture.componentInstance.mappedSeasons()['1'];
        return [Number(first.id), Number(second.id)];
    }

    function seasonToggleRequest(ids: number[], markWatched: boolean) {
        return {
            seasonKey: '1',
            markWatched,
            requests: ids.map((contentXtreamId, index) => ({
                contentXtreamId,
                nextPosition: markWatched
                    ? createPosition({
                          contentXtreamId,
                          episodeNumber: index + 1,
                          positionSeconds: 100,
                      })
                    : null,
            })),
        };
    }

    function snackBarCalls(): unknown[][] {
        return (TestBed.inject(LazySnackBar).open as jest.Mock).mock.calls;
    }

    function expectSeasonToggleSnackbar(key: string): void {
        const failed = key === 'XTREAM.SERIES_WATCH_UPDATE_FAILED';
        expect(TestBed.inject(LazySnackBar).open).toHaveBeenCalledWith(
            key,
            failed ? 'CLOSE' : undefined,
            expect.objectContaining({
                politeness: failed ? 'assertive' : 'polite',
                panelClass: expect.arrayContaining([
                    failed
                        ? 'app-notification--error'
                        : 'app-notification--success',
                ]),
            })
        );
    }

    beforeEach(async () => {
        repositoryRows = [];
        repositoryOrder = [];
        selectedItem.set(createVodItem(SERIES_A_ID));
        currentPlaylist.set({ _id: PLAYLIST_ID });
        vodSeriesSeasonsResource.set([]);

        getSeriesPlaybackPositions.mockReset();
        getSeriesPlaybackPositions.mockImplementation(
            async (
                _playlistId: string,
                seriesXtreamId: number
            ): Promise<PlaybackPositionData[]> =>
                repositoryRows.filter(
                    (position) => position.seriesXtreamId === seriesXtreamId
                )
        );
        savePlaybackPosition.mockReset();
        savePlaybackPosition.mockImplementation(
            async (
                _playlistId: string,
                position: PlaybackPositionData
            ): Promise<void> => {
                repositoryOrder.push(`save:${position.contentXtreamId}`);
                repositoryRows = repositoryRows.filter(
                    (row) => row.contentXtreamId !== position.contentXtreamId
                );
                repositoryRows.push(position);
            }
        );
        clearPlaybackPosition.mockReset();
        clearPlaybackPosition.mockImplementation(
            async (
                _playlistId: string,
                contentXtreamId: number
            ): Promise<void> => {
                repositoryOrder.push(`clear:${contentXtreamId}`);
                repositoryRows = repositoryRows.filter(
                    (row) => row.contentXtreamId !== contentXtreamId
                );
            }
        );
        savePlaybackPositionOrThrow
            .mockReset()
            .mockImplementation(savePlaybackPosition);
        clearPlaybackPositionOrThrow
            .mockReset()
            .mockImplementation(clearPlaybackPosition);
        refreshPositions.mockReset();
        refreshPositions.mockResolvedValue(undefined);

        await TestBed.configureTestingModule({
            imports: [StalkerSeriesViewComponent],
            providers: [
                {
                    provide: StalkerEpisodeResolver,
                    useValue: {
                        resolveCommand: async (
                            _playlist: unknown,
                            episode: { originalId?: string }
                        ) => `/media/file_${episode.originalId}.mpg`,
                        resolveDownload: async () =>
                            'https://cdn.example.test/episode.mpg',
                    },
                },
                {
                    provide: StalkerStore,
                    useValue: {
                        selectedItem,
                        selectedContentType: signal<'series' | 'vod'>('vod'),
                        currentPlaylist,
                        getSerialSeasonsResource: () => [],
                        getVodSeriesSeasonsResource: () =>
                            vodSeriesSeasonsResource(),
                        isVodSeriesSeasonsLoading: signal(false),
                        isSerialSeasonsLoading: signal(false),
                        fetchVodSeriesEpisodes: jest
                            .fn()
                            .mockResolvedValue([createProviderEpisode()]),
                        resolveVodPlayback: jest.fn(),
                        fetchLinkToPlay: jest.fn(),
                        clearSelectedItem: jest.fn(),
                    },
                },
                {
                    provide: PORTAL_PLAYBACK_POSITIONS,
                    useValue: {
                        getSeriesPlaybackPositions,
                        savePlaybackPosition,
                        clearPlaybackPosition,
                        savePlaybackPositionOrThrow,
                        clearPlaybackPositionOrThrow,
                    },
                },
                {
                    provide: PlaybackPositionRuntimeBridgeService,
                    useValue: {
                        onPlaybackPositionUpdate: jest
                            .fn()
                            .mockReturnValue(jest.fn()),
                    },
                },
                {
                    provide: PORTAL_EXTERNAL_PLAYBACK,
                    useValue: { activeSession: signal(null) },
                },
                {
                    provide: PORTAL_PLAYER,
                    useValue: {
                        isEmbeddedPlayer: jest.fn().mockReturnValue(true),
                        openResolvedPlayback: jest.fn(),
                        openExternalPlayback: jest.fn(),
                    },
                },
                {
                    provide: CrossPortalSimilarService,
                    useValue: {
                        isAvailable: false,
                        matchRecommendations: jest.fn(),
                        buildLink: jest.fn(),
                    },
                },
                {
                    provide: Router,
                    useValue: {
                        navigate: jest.fn(),
                        navigateByUrl: jest.fn(),
                    },
                },
                {
                    provide: DownloadsService,
                    useValue: { startDownload: jest.fn() },
                },
                {
                    provide: TmdbEnrichmentService,
                    useValue: {
                        isEnabled: () => false,
                        getSeason: jest.fn(),
                        getSeasonEpisodes: jest.fn(),
                    },
                },
                {
                    provide: LazySnackBar,
                    useValue: { open: jest.fn().mockResolvedValue(null) },
                },
                {
                    provide: StalkerCatalogFacadeService,
                    useValue: { refreshPositions },
                },
                {
                    provide: TranslateService,
                    useValue: {
                        instant: (key: string) => key,
                        get: (key: string) => of(key),
                        stream: (key: string) => of(key),
                        onLangChange: EMPTY,
                        onTranslationChange: EMPTY,
                        onDefaultLangChange: EMPTY,
                    },
                },
            ],
        })
            .overrideComponent(StalkerSeriesViewComponent, {
                set: { template: '' },
            })
            .compileComponents();

        fixture = TestBed.createComponent(StalkerSeriesViewComponent);
    });

    afterEach(() => {
        fixture.destroy();
        jest.restoreAllMocks();
    });

    it('ignores an old episode response after navigating to another season slice', async () => {
        await startWithTwoLoadedEpisodes();
        const store = TestBed.inject(StalkerStore);
        let finishOld!: (episodes: VodSeriesSeasonVm['episodes']) => void;
        jest.spyOn(store, 'fetchVodSeriesEpisodes').mockImplementationOnce(
            () =>
                new Promise((resolve) => {
                    finishOld = resolve;
                })
        );
        const oldLoad = fixture.componentInstance.loadEpisodesForSeason(
            fixture.componentInstance.vodSeriesSeasons()[0]
        );
        selectedItem.set({
            ...createVodItem(SERIES_B_ID),
            info: { name: 'Series B s02' },
        });
        vodSeriesSeasonsResource.set([createSeason(SERIES_B_ID)]);
        await settle();
        expect(fixture.componentInstance.quickStartAction()?.episodeLabel).toBe(
            'S02E01'
        );
        finishOld([createProviderEpisode('old-season-episode')]);
        await oldLoad;
        await settle();
        expect(fixture.componentInstance.mappedSeasons()['2']).toEqual([]);
        await fixture.componentInstance.loadEpisodesForSeason(
            fixture.componentInstance.vodSeriesSeasons()[0]
        );
        await settle();
        expect(fixture.componentInstance.mappedSeasons()['2'][0].season).toBe(
            2
        );
    });

    it('stops a season batch before the next episode when the profile changes', async () => {
        const [first, second] = await startWithTwoLoadedEpisodes();
        const resolvePlayback = jest
            .spyOn(TestBed.inject(StalkerStore), 'resolveVodPlayback')
            .mockResolvedValue(null as never);
        let release!: () => void;
        savePlaybackPositionOrThrow.mockImplementationOnce(
            () => new Promise<void>((resolve) => (release = resolve))
        );
        const pending =
            fixture.componentInstance.handleSeasonPlaybackToggleRequested(
                seasonToggleRequest([first, second], true)
            );
        await new Promise((resolve) => setTimeout(resolve, 0));
        fixture.componentInstance.onEpisodeClicked(
            fixture.componentInstance.mappedSeasons()['1'][0]
        );
        setActivePersonalScope('profile:22222222-2222-4222-8222-222222222222');
        window.dispatchEvent(new Event('iptvnator-profile-switched'));
        release();
        await pending;
        expect(savePlaybackPositionOrThrow).toHaveBeenCalledTimes(1);
        expect(repositoryOrder).toEqual([]);
        expect(resolvePlayback).not.toHaveBeenCalled();
    });

    it('starts an incoming profile episode without waiting for the retired watch batch', async () => {
        const [first, second] = await startWithTwoLoadedEpisodes();
        const resolvePlayback = jest
            .spyOn(TestBed.inject(StalkerStore), 'resolveVodPlayback')
            .mockResolvedValue({
                streamUrl: 'https://media.example.test/episode',
                title: 'Synthetic episode',
            });
        let finish!: () => void;
        savePlaybackPositionOrThrow.mockImplementationOnce(
            () => new Promise<void>((done) => (finish = done))
        );
        const old =
            fixture.componentInstance.handleSeasonPlaybackToggleRequested(
                seasonToggleRequest([first, second], true)
            );
        await new Promise((done) => setTimeout(done, 0));
        setActivePersonalScope('profile:22222222-2222-4222-8222-222222222222');
        window.dispatchEvent(new Event('iptvnator-profile-switched'));
        await settle();
        try {
            expect(fixture.componentInstance.seasonWatchBatchRunning()).toBe(
                false
            );
            fixture.componentInstance.onEpisodeClicked(
                fixture.componentInstance.mappedSeasons()['1'][0]
            );
            await Promise.resolve();
            expect(resolvePlayback).toHaveBeenCalledTimes(1);
        } finally {
            finish();
            await old;
        }
    });

    it('keeps a new profile batch and its held episode when the outgoing batch finally settles', async () => {
        const [first, second] = await startWithTwoLoadedEpisodes();
        const resolvePlayback = jest
            .spyOn(TestBed.inject(StalkerStore), 'resolveVodPlayback')
            .mockResolvedValue({
                streamUrl: 'https://media.example.test/episode',
                title: 'Synthetic episode',
            });
        let finishOld!: () => void;
        let finishNew!: () => void;
        savePlaybackPositionOrThrow
            .mockImplementationOnce(
                () => new Promise<void>((done) => (finishOld = done))
            )
            .mockImplementationOnce(
                () => new Promise<void>((done) => (finishNew = done))
            );
        const old =
            fixture.componentInstance.handleSeasonPlaybackToggleRequested(
                seasonToggleRequest([first], true)
            );
        await new Promise((done) => setTimeout(done, 0));
        setActivePersonalScope('profile:22222222-2222-4222-8222-222222222222');
        window.dispatchEvent(new Event('iptvnator-profile-switched'));
        await settle();
        const incoming =
            fixture.componentInstance.handleSeasonPlaybackToggleRequested(
                seasonToggleRequest([second], true)
            );
        await new Promise((done) => setTimeout(done, 0));
        try {
            expect(savePlaybackPositionOrThrow).toHaveBeenCalledTimes(2);
            fixture.componentInstance.onEpisodeClicked(
                fixture.componentInstance.mappedSeasons()['1'][0]
            );
            finishOld();
            await old;
            expect(fixture.componentInstance.seasonWatchBatchRunning()).toBe(
                true
            );
            expect(resolvePlayback).not.toHaveBeenCalled();
            finishNew();
            await incoming;
            expect(resolvePlayback).toHaveBeenCalledTimes(1);
        } finally {
            finishOld();
            finishNew?.();
            await Promise.all([old, incoming]);
        }
    });

    it('marks a season watched sequentially, counting failed legacy cleanup as watched', async () => {
        const [firstId, secondId] = await startWithTwoLoadedEpisodes();
        const loadsBefore = getSeriesPlaybackPositions.mock.calls.length;
        // The second episode saves its scoped row but fails legacy cleanup —
        // that outcome is still a watched episode, not a batch failure.
        savePlaybackPositionOrThrow.mockImplementation(
            async (playlistId: string, position: PlaybackPositionData) => {
                await savePlaybackPosition(playlistId, position);
                if (position.contentXtreamId === secondId) {
                    throw new StalkerSeriesPositionPartialSaveError('cleanup');
                }
            }
        );

        await fixture.componentInstance.handleSeasonPlaybackToggleRequested(
            seasonToggleRequest([firstId, secondId], true)
        );

        expect(repositoryOrder).toEqual([
            `save:${firstId}`,
            `save:${secondId}`,
        ]);
        expect(getSeriesPlaybackPositions.mock.calls.length).toBe(loadsBefore);
        const positions = fixture.componentInstance.episodePlaybackPositions();
        expect(positions.get(secondId)?.positionSeconds).toBe(100);
        expectSeasonToggleSnackbar('XTREAM.SEASON_MARKED_WATCHED');
        // The catalog grid's progress badge source must follow the batch.
        expect(refreshPositions).toHaveBeenCalledWith(PLAYLIST_ID);
        expect(fixture.componentInstance.seasonWatchBatchRunning()).toBe(false);
    });

    it('holds an episode start until the watched batch settled', async () => {
        const [firstId, secondId] = await startWithTwoLoadedEpisodes();
        const store = TestBed.inject(StalkerStore);
        const resolvePlayback = jest
            .spyOn(store, 'resolveVodPlayback')
            .mockResolvedValue(null as never);
        let finishSave: () => void = () => undefined;
        savePlaybackPositionOrThrow.mockImplementationOnce(
            () => new Promise<void>((resolve) => (finishSave = resolve))
        );
        const batch =
            fixture.componentInstance.handleSeasonPlaybackToggleRequested(
                seasonToggleRequest([firstId, secondId], true)
            );
        await Promise.resolve();
        expect(fixture.componentInstance.seasonWatchBatchRunning()).toBe(true);

        // The batch rewrites the rows a start resumes from: the episode
        // chosen meanwhile waits for it instead of resuming from a row
        // the batch is about to mark.
        const [first] = fixture.componentInstance.mappedSeasons()['1'];
        fixture.componentInstance.onEpisodeClicked(first);
        expect(resolvePlayback).not.toHaveBeenCalled();
        expect(fixture.componentInstance.quickStartButton()?.disabled).toBe(
            true
        );

        finishSave();
        await batch;
        expect(fixture.componentInstance.seasonWatchBatchRunning()).toBe(false);
        expect(resolvePlayback).toHaveBeenCalledTimes(1);
    });

    it('releases a held Play for the incoming series after the outgoing batch settles', async () => {
        const [firstId, secondId] = await startWithTwoLoadedEpisodes();
        const resolvePlayback = jest
            .spyOn(TestBed.inject(StalkerStore), 'resolveVodPlayback')
            .mockResolvedValue(null as never);
        let finishSave!: () => void;
        savePlaybackPositionOrThrow.mockImplementationOnce(
            () => new Promise<void>((resolve) => (finishSave = resolve))
        );
        const component = fixture.componentInstance;
        const batch = component.handleSeasonPlaybackToggleRequested(
            seasonToggleRequest([firstId, secondId], true)
        );
        await Promise.resolve();
        selectedItem.set(createVodItem(SERIES_B_ID));
        vodSeriesSeasonsResource.set([createSeason(SERIES_B_ID)]);
        await settle();
        component.vodSeriesSeasons.set([
            createSeason(SERIES_B_ID, [
                createProviderEpisode('synthetic-b-episode'),
            ]),
        ]);
        await settle();
        expect(component.mappedSeasons()['1'][0]).toBeDefined();
        component.onEpisodeClicked(component.mappedSeasons()['1'][0]);
        expect(resolvePlayback).not.toHaveBeenCalled();
        finishSave();
        await batch;
        await settle();
        expect(resolvePlayback).toHaveBeenCalledTimes(1);
    });

    it('drops an episode held during a batch once the viewer switched series', async () => {
        const [firstId, secondId] = await startWithTwoLoadedEpisodes();
        const store = TestBed.inject(StalkerStore);
        const resolvePlayback = jest
            .spyOn(store, 'resolveVodPlayback')
            .mockResolvedValue(null as never);
        let finishSave: () => void = () => undefined;
        savePlaybackPositionOrThrow.mockImplementationOnce(
            () => new Promise<void>((resolve) => (finishSave = resolve))
        );
        const batch =
            fixture.componentInstance.handleSeasonPlaybackToggleRequested(
                seasonToggleRequest([firstId, secondId], true)
            );
        await Promise.resolve();
        const [first] = fixture.componentInstance.mappedSeasons()['1'];
        fixture.componentInstance.onEpisodeClicked(first);

        // Episode identities overlap across series: the held choice must
        // not resolve against the series now on screen.
        selectedItem.set(createVodItem(SERIES_B_ID));
        await settle();
        finishSave();
        await batch;

        expect(resolvePlayback).not.toHaveBeenCalled();
    });

    it('closes the player a forced launch opened after the viewer left the series', async () => {
        await startWithTwoLoadedEpisodes();
        const store = TestBed.inject(StalkerStore);
        jest.spyOn(store, 'resolveVodPlayback').mockResolvedValue({
            streamUrl: 'http://stalker.example/episode.mpg',
            title: 'Episode',
            contentInfo: {
                playlistId: PLAYLIST_ID,
                contentXtreamId: 1,
                contentType: 'episode',
                seriesXtreamId: SERIES_A_ID,
            },
        } as never);
        const player = TestBed.inject(PORTAL_PLAYER) as unknown as {
            openExternalPlayback: jest.Mock;
        };
        const external = TestBed.inject(
            PORTAL_EXTERNAL_PLAYBACK
        ) as unknown as { closeSession?: jest.Mock };
        external.closeSession = jest.fn().mockResolvedValue(undefined);
        const opened = { id: 'mpv-9', status: 'launching' };
        let finishLaunch: () => void = () => undefined;
        player.openExternalPlayback.mockImplementationOnce(
            () =>
                new Promise((resolve) => {
                    finishLaunch = () => resolve(opened);
                })
        );
        const [first] = fixture.componentInstance.mappedSeasons()['1'];
        fixture.componentInstance.onEpisodeClicked(first, undefined, 'mpv');
        await settle();
        await new Promise((resolve) => setTimeout(resolve));
        expect(player.openExternalPlayback).toHaveBeenCalledTimes(1);

        // The viewer opens another series while the launch sits inside the
        // player IPC: the player it opens must not stay beside that one.
        selectedItem.set(createVodItem(SERIES_B_ID));
        await settle();
        finishLaunch();
        await settle();
        await new Promise((resolve) => setTimeout(resolve));

        expect(external.closeSession).toHaveBeenCalledWith(opened);
    });

    it('keeps surviving clears and reports a partial season unwatch failure', async () => {
        const [firstId, secondId] = await startWithTwoLoadedEpisodes();
        repositoryRows = [firstId, secondId].map((contentXtreamId, index) =>
            createPosition({
                contentXtreamId,
                episodeNumber: index + 1,
                positionSeconds: 100,
            })
        );
        selectedItem.set(createVodItem(SERIES_A_ID));
        await settle();
        clearPlaybackPositionOrThrow.mockImplementation(
            async (playlistId: string, contentXtreamId: number) => {
                if (contentXtreamId === secondId) {
                    throw new Error('clear rejected');
                }
                return clearPlaybackPosition(playlistId, contentXtreamId);
            }
        );

        await fixture.componentInstance.handleSeasonPlaybackToggleRequested(
            seasonToggleRequest([firstId, secondId], false)
        );

        const positions = fixture.componentInstance.episodePlaybackPositions();
        expect(positions.has(firstId)).toBe(false);
        expect(positions.get(secondId)?.positionSeconds).toBe(100);
        expectSeasonToggleSnackbar('XTREAM.SEASON_MARKED_UNWATCHED_PARTIAL');
        // A partial success changed rows — the badge refresh still runs.
        expect(refreshPositions).toHaveBeenCalledWith(PLAYLIST_ID);
    });

    it('suppresses feedback when the series changes while the batch drains', async () => {
        const [firstId, secondId] = await startWithTwoLoadedEpisodes();
        const callsBefore = snackBarCalls().length;

        const pending =
            fixture.componentInstance.handleSeasonPlaybackToggleRequested(
                seasonToggleRequest([firstId, secondId], true)
            );
        // The user opens another series before the mutation queue drains.
        selectedItem.set(createVodItem(SERIES_B_ID));
        await pending;

        expect(snackBarCalls().length).toBe(callsBefore);
        expect(fixture.componentInstance.seasonWatchBatchRunning()).toBe(false);
    });

    describe('series scope', () => {
        function createSecondSeason(
            episodes: VodSeriesSeasonVm['episodes'] = []
        ): VodSeriesSeasonVm {
            return {
                id: 'season-2',
                video_id: String(SERIES_A_ID),
                name: 'Season 2',
                season_number: '2',
                episodes,
                isLoading: false,
                isExpanded: false,
            };
        }

        // The real mapper is the oracle for the tracking ids a hydrated
        // season will produce, so legacy rows can be seeded BEFORE the
        // toggle hydrates that season.
        const s2ProviderEpisode = () =>
            createProviderEpisode('provider-episode-s2', 1);
        const s2Mapped = mapVodSeriesEpisodes(
            [createSecondSeason([s2ProviderEpisode()])],
            { parentSeriesId: SERIES_A_ID, fallbackPoster: '' }
        )['2'][0] as StalkerMappedEpisode;
        const S2_SCOPED_ID = Number(s2Mapped.id);
        const S2_LEGACY_ID = Number(s2Mapped.legacyTrackingId);

        function seriesToggleRequest(ids: number[], markWatched: boolean) {
            return {
                markWatched,
                requests: ids.map((contentXtreamId, index) => ({
                    contentXtreamId,
                    nextPosition: markWatched
                        ? createPosition({
                              contentXtreamId,
                              episodeNumber: index + 1,
                              positionSeconds: 100,
                          })
                        : null,
                })),
            };
        }

        async function startWithLazySecondSeason(): Promise<number> {
            vodSeriesSeasonsResource.set([
                {
                    id: 'season-1',
                    video_id: String(SERIES_A_ID),
                    name: 'Season 1',
                    season_number: '1',
                },
            ]);
            await settle();
            fixture.componentInstance.vodSeriesSeasons.set([
                createSeason(SERIES_A_ID, [createProviderEpisode()]),
                createSecondSeason(),
            ]);
            await settle();
            return Number(fixture.componentInstance.mappedSeasons()['1'][0].id);
        }

        function mockSecondSeasonFetch(): jest.Mock {
            const fetch = TestBed.inject(StalkerStore)
                .fetchVodSeriesEpisodes as jest.Mock;
            fetch.mockResolvedValue([s2ProviderEpisode()]);
            return fetch;
        }

        it.each([false, true])(
            'abandons lazy series edits across a profile switch, return=%s',
            async (returnToOwner) => {
                const owner =
                    'profile:11111111-1111-4111-8111-111111111111' as const;
                setActivePersonalScope(owner);
                const firstId = await startWithLazySecondSeason();
                let release!: (episodes: unknown[]) => void;
                const fetch = mockSecondSeasonFetch();
                fetch.mockImplementation(
                    () => new Promise((resolve) => (release = resolve))
                );
                const pending =
                    fixture.componentInstance.handleSeriesPlaybackToggleRequested(
                        seriesToggleRequest([firstId], true)
                    );
                setActivePersonalScope(
                    'profile:22222222-2222-4222-8222-222222222222'
                );
                window.dispatchEvent(new Event('iptvnator-profile-switched'));
                if (returnToOwner) {
                    setActivePersonalScope(owner);
                    window.dispatchEvent(
                        new Event('iptvnator-profile-switched')
                    );
                }
                release([s2ProviderEpisode()]);
                await pending;
                expect(repositoryOrder).toEqual([]);
                expect(
                    fixture.componentInstance.seasonWatchBatchRunning()
                ).toBe(false);
            }
        );

        it('marks every season directly when all seasons are loaded', async () => {
            const [firstId, secondId] = await startWithTwoLoadedEpisodes();

            await fixture.componentInstance.handleSeriesPlaybackToggleRequested(
                seriesToggleRequest([firstId, secondId], true)
            );

            expect(repositoryOrder).toEqual([
                `save:${firstId}`,
                `save:${secondId}`,
            ]);
            expectSeasonToggleSnackbar('XTREAM.SEASON_MARKED_WATCHED');
            expect(refreshPositions).toHaveBeenCalledWith(PLAYLIST_ID);
            expect(fixture.componentInstance.seasonWatchBatchRunning()).toBe(
                false
            );
        });

        it('hydrates lazy seasons, then marks them with legacy-row cleanup', async () => {
            // A pre-scope legacy row for the NOT-yet-hydrated season 2
            // episode: the sync reconcile after hydration must surface it so
            // the save cleans it up — enqueuing against the effect-fed maps
            // would miss it (the effect only flushes on the next CD tick).
            repositoryRows = [
                createPosition({
                    contentXtreamId: S2_LEGACY_ID,
                    seasonNumber: 2,
                    episodeNumber: 1,
                }),
            ];
            const firstId = await startWithLazySecondSeason();
            const fetch = mockSecondSeasonFetch();

            await fixture.componentInstance.handleSeriesPlaybackToggleRequested(
                seriesToggleRequest([firstId], true)
            );

            expect(fetch).toHaveBeenCalledWith(
                String(SERIES_A_ID),
                'season-2',
                expect.any(Function)
            );
            expect(repositoryOrder).toEqual([
                `save:${firstId}`,
                `save:${S2_SCOPED_ID}`,
                `clear:${S2_LEGACY_ID}`,
            ]);
            expect(
                repositoryRows.some(
                    (row) => row.contentXtreamId === S2_LEGACY_ID
                )
            ).toBe(false);
            expectSeasonToggleSnackbar('XTREAM.SEASON_MARKED_WATCHED');
            expect(refreshPositions).toHaveBeenCalledWith(PLAYLIST_ID);
        });

        it('treats an empty portal answer as loaded instead of eternally pending', async () => {
            // The portal ANSWERS for season 2 but reports zero episodes. The
            // season is then loaded-and-empty, not pending: the rest of the
            // series still gets marked, the countless label unblocks, and a
            // follow-up toggle must not re-fetch the empty season.
            const firstId = await startWithLazySecondSeason();
            const fetch = TestBed.inject(StalkerStore)
                .fetchVodSeriesEpisodes as jest.Mock;
            fetch.mockResolvedValue([]);

            await fixture.componentInstance.handleSeriesPlaybackToggleRequested(
                seriesToggleRequest([firstId], true)
            );

            expect(fetch).toHaveBeenCalledTimes(1);
            expect(repositoryOrder).toEqual([`save:${firstId}`]);
            expectSeasonToggleSnackbar('XTREAM.SEASON_MARKED_WATCHED');
            expect(fixture.componentInstance.hasUnloadedVodSeasons()).toBe(
                false
            );

            // Everything loaded is now watched and nothing is pending — an
            // empty follow-up mark request is a no-op, not another fetch.
            await fixture.componentInstance.handleSeriesPlaybackToggleRequested(
                seriesToggleRequest([], true)
            );
            expect(fetch).toHaveBeenCalledTimes(1);
            expect(repositoryOrder).toEqual([`save:${firstId}`]);
        });

        it('reuses an in-flight tab-click season load instead of duplicating it', async () => {
            const firstId = await startWithLazySecondSeason();
            let releaseFetch!: (episodes: unknown[]) => void;
            const fetch = TestBed.inject(StalkerStore)
                .fetchVodSeriesEpisodes as jest.Mock;
            fetch.mockImplementation(
                () =>
                    new Promise((resolve) => {
                        releaseFetch = resolve;
                    })
            );

            // The user opened the season tab; that load is still on the
            // wire when the series action starts hydrating — it must join
            // the in-flight request, not start a second one whose failure
            // could abort the toggle independently.
            const season2 = fixture.componentInstance.vodSeriesSeasons()[1];
            const tabLoad =
                fixture.componentInstance.loadEpisodesForSeason(season2);
            const pending =
                fixture.componentInstance.handleSeriesPlaybackToggleRequested(
                    seriesToggleRequest([firstId], true)
                );
            releaseFetch([s2ProviderEpisode()]);
            await Promise.all([tabLoad, pending]);

            expect(fetch).toHaveBeenCalledTimes(1);
            expect(repositoryOrder).toEqual([
                `save:${firstId}`,
                `save:${S2_SCOPED_ID}`,
            ]);
            expectSeasonToggleSnackbar('XTREAM.SEASON_MARKED_WATCHED');
        });

        it('aborts with zero writes when hydrating a season fails', async () => {
            const firstId = await startWithLazySecondSeason();
            (
                TestBed.inject(StalkerStore).fetchVodSeriesEpisodes as jest.Mock
            ).mockRejectedValue(new Error('portal down'));

            await fixture.componentInstance.handleSeriesPlaybackToggleRequested(
                seriesToggleRequest([firstId], true)
            );

            expect(repositoryOrder).toEqual([]);
            expectSeasonToggleSnackbar('XTREAM.SERIES_WATCH_UPDATE_FAILED');
            expect(refreshPositions).not.toHaveBeenCalled();
            expect(fixture.componentInstance.seasonWatchBatchRunning()).toBe(
                false
            );
        });

        it('aborts silently when the series changes during hydration', async () => {
            const firstId = await startWithLazySecondSeason();
            let releaseFetch!: (episodes: unknown[]) => void;
            (
                TestBed.inject(StalkerStore).fetchVodSeriesEpisodes as jest.Mock
            ).mockImplementation(
                () =>
                    new Promise((resolve) => {
                        releaseFetch = resolve;
                    })
            );
            const callsBefore = snackBarCalls().length;

            const pending =
                fixture.componentInstance.handleSeriesPlaybackToggleRequested(
                    seriesToggleRequest([firstId], true)
                );
            selectedItem.set(createVodItem(SERIES_B_ID));
            releaseFetch([s2ProviderEpisode()]);
            await pending;

            expect(repositoryOrder).toEqual([]);
            expect(snackBarCalls().length).toBe(callsBefore);
            expect(fixture.componentInstance.seasonWatchBatchRunning()).toBe(
                false
            );
        });

        it('reports a zero count when hydration reveals nothing to mark', async () => {
            // Every episode — loaded and hydrated alike — is already
            // watched, but the empty mark request must still be honored
            // (the container cannot know before hydration).
            const firstId = await startWithLazySecondSeason();
            repositoryRows = [
                createPosition({
                    contentXtreamId: firstId,
                    positionSeconds: 100,
                }),
                createPosition({
                    contentXtreamId: S2_SCOPED_ID,
                    seasonNumber: 2,
                    positionSeconds: 100,
                }),
            ];
            selectedItem.set(createVodItem(SERIES_A_ID));
            await settle();
            mockSecondSeasonFetch();
            const writesBefore = repositoryOrder.length;

            await fixture.componentInstance.handleSeriesPlaybackToggleRequested(
                seriesToggleRequest([], true)
            );

            expect(repositoryOrder.length).toBe(writesBefore);
            expectSeasonToggleSnackbar('XTREAM.SEASON_MARKED_WATCHED');
        });

        it('locks the season toggle while hydration is in flight', async () => {
            const firstId = await startWithLazySecondSeason();
            let releaseFetch!: (episodes: unknown[]) => void;
            (
                TestBed.inject(StalkerStore).fetchVodSeriesEpisodes as jest.Mock
            ).mockImplementation(
                () =>
                    new Promise((resolve) => {
                        releaseFetch = resolve;
                    })
            );

            const pending =
                fixture.componentInstance.handleSeriesPlaybackToggleRequested(
                    seriesToggleRequest([firstId], true)
                );
            expect(fixture.componentInstance.seasonWatchBatchRunning()).toBe(
                true
            );
            // A season toggle during hydration must not enqueue anything.
            await fixture.componentInstance.handleSeasonPlaybackToggleRequested(
                seasonToggleRequest([firstId], true)
            );
            expect(repositoryOrder).toEqual([]);

            releaseFetch([s2ProviderEpisode()]);
            await pending;

            expect(repositoryOrder).toEqual([
                `save:${firstId}`,
                `save:${S2_SCOPED_ID}`,
            ]);
            expect(fixture.componentInstance.seasonWatchBatchRunning()).toBe(
                false
            );
        });
    });
});
