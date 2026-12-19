import { EMPTY, of } from 'rxjs';
import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatSnackBar } from '@angular/material/snack-bar';
import { Router } from '@angular/router';
import { TranslateService } from '@ngx-translate/core';
import {
    PORTAL_EXTERNAL_PLAYBACK,
    PORTAL_PLAYBACK_POSITIONS,
    PORTAL_PLAYER,
    SERIES_QUICK_START_ACTION_KIND,
    type SeriesResumeTarget,
} from '@iptvnator/portal/shared/util';
import {
    StalkerEpisodeResolver,
    type StalkerVodSource,
} from '@iptvnator/portal/stalker/data-access';
import { StalkerStore } from '@iptvnator/portal/stalker/data-access/store';
import { TmdbEnrichmentService } from '@iptvnator/shared/tmdb-runtime';
import type {
    PlaybackPositionData,
    ResolvedPortalPlayback,
    XtreamSerieEpisode,
} from '@iptvnator/shared/interfaces';
import { StalkerSeriesViewComponent } from './stalker-series-view.component';
import { STALKER_SERIES_RESUME_TARGET } from './stalker-series-resume';

/**
 * Dashboard "Continue watching" handoff into the Stalker series view: the
 * one-shot resume target provided through `STALKER_SERIES_RESUME_TARGET`.
 */
describe('StalkerSeriesViewComponent dashboard resume handoff', () => {
    let fixture: ComponentFixture<StalkerSeriesViewComponent>;
    const selectedContentType = signal<'series' | 'vod'>('series');
    const selectedItem = signal<StalkerVodSource | null>(null);
    const serialSeasons = signal<unknown[]>([]);
    const vodSeasons = signal<unknown[]>([]);
    const seriesResumeTarget = signal<SeriesResumeTarget | null>(null);
    const resolveVodPlayback = jest.fn();
    const fetchVodSeriesEpisodes = jest.fn();
    const getSeriesPlaybackPositions = jest.fn();
    const savePlaybackPositionOrThrow = jest.fn();
    const openResolvedPlayback = jest.fn();
    const currentPlaylist = signal({
        _id: 'stalker-1',
        title: 'Portal',
        portalUrl: 'https://stalker.example',
        macAddress: '00:1A:79:12:34:56',
    });

    async function stabilize(): Promise<void> {
        fixture.detectChanges();
        await fixture.whenStable();
    }

    /** Runs the effect chain until the async position read has landed. */
    async function settle(): Promise<void> {
        await stabilize();
        await stabilize();
        await stabilize();
    }

    function trackingIdOf(seasonKey: string, episodeNum: number): number {
        return Number(
            fixture.componentInstance
                .mappedSeasons()
                [seasonKey]?.find(
                    (episode) => Number(episode.episode_num) === episodeNum
                )?.id
        );
    }

    beforeEach(async () => {
        selectedContentType.set('series');
        selectedItem.set({
            id: '30001',
            cmd: '/media/file_30001.mpg',
            info: { name: 'Regular Series', movie_image: 'poster.jpg' },
        });
        serialSeasons.set([
            {
                id: 'season-1',
                name: 'Season 1',
                cmd: '/media/file_30001.mpg',
                series: [1, 2],
            },
        ]);
        vodSeasons.set([]);
        seriesResumeTarget.set(null);
        resolveVodPlayback
            .mockReset()
            .mockImplementation(
                async (
                    _command: string,
                    title: string,
                    thumbnail: string,
                    _episodeNumber: number,
                    episodeId: number,
                    startTime?: number
                ) => ({
                    streamUrl: 'https://resolved.example/episode.mpg',
                    title,
                    thumbnail,
                    startTime,
                    contentInfo: {
                        playlistId: 'stalker-1',
                        contentXtreamId: episodeId,
                        contentType: 'episode',
                        seriesXtreamId: Number(selectedItem()?.id ?? 0),
                    },
                })
            );
        fetchVodSeriesEpisodes.mockReset();
        getSeriesPlaybackPositions.mockReset().mockResolvedValue([]);
        savePlaybackPositionOrThrow.mockReset();
        openResolvedPlayback.mockReset();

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
                        selectedContentType,
                        currentPlaylist,
                        getSerialSeasonsResource: () => serialSeasons(),
                        getVodSeriesSeasonsResource: () => vodSeasons(),
                        isVodSeriesSeasonsLoading: signal(false),
                        isSerialSeasonsLoading: signal(false),
                        fetchVodSeriesEpisodes,
                        resolveVodPlayback,
                        fetchLinkToPlay: jest.fn(),
                        clearSelectedItem: jest.fn(),
                    },
                },
                {
                    provide: PORTAL_EXTERNAL_PLAYBACK,
                    useValue: { activeSession: signal(null) },
                },
                {
                    provide: PORTAL_PLAYBACK_POSITIONS,
                    useValue: {
                        getSeriesPlaybackPositions,
                        savePlaybackPosition: jest.fn(),
                        savePlaybackPositionOrThrow,
                        clearPlaybackPosition: jest.fn(),
                        clearPlaybackPositionOrThrow: jest.fn(),
                    },
                },
                {
                    provide: PORTAL_PLAYER,
                    useValue: {
                        isEmbeddedPlayer: () => false,
                        openResolvedPlayback,
                    },
                },
                {
                    provide: STALKER_SERIES_RESUME_TARGET,
                    useValue: seriesResumeTarget,
                },
                { provide: Router, useValue: { navigateByUrl: jest.fn() } },
                {
                    provide: TmdbEnrichmentService,
                    useValue: {
                        isEnabled: () => false,
                        getSeason: jest.fn().mockResolvedValue(null),
                        getSeasonEpisodes: jest.fn(),
                    },
                },
                { provide: MatSnackBar, useValue: { open: jest.fn() } },
                {
                    provide: TranslateService,
                    useValue: {
                        instant: (key: string) => key,
                        get: (key: string) => of(key),
                        stream: (key: string) => of(key),
                        currentLang: 'en',
                        defaultLang: 'en',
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

    afterEach(() => fixture.destroy());

    it('plays an episode from the beginning despite its saved offset', async () => {
        getSeriesPlaybackPositions.mockImplementation(async () => [
            {
                playlistId: 'stalker-1',
                contentXtreamId: trackingIdOf('1', 2),
                contentType: 'episode',
                seriesXtreamId: 30001,
                seasonNumber: 1,
                episodeNumber: 2,
                positionSeconds: 300,
                durationSeconds: 1800,
            } satisfies PlaybackPositionData,
        ]);
        await stabilize();
        const episode = fixture.componentInstance
            .mappedSeasons()
            ?.['1']?.find((item) => Number(item.episode_num) === 2);
        expect(episode).toBeDefined();

        fixture.componentInstance.onEpisodeRestartRequested(
            episode as XtreamSerieEpisode
        );
        await settle();

        expect(resolveVodPlayback).toHaveBeenCalledWith(
            '/media/file_30001.mpg',
            'Regular Series',
            'poster.jpg',
            2,
            trackingIdOf('1', 2),
            0
        );
    });

    it('resumes the handoff episode at its saved offset once the series positions are read', async () => {
        // Position saved under the episode's own tracking id — resolved
        // lazily, since a regular-series id hashes the season command.
        getSeriesPlaybackPositions.mockImplementation(async () => [
            {
                playlistId: 'stalker-1',
                contentXtreamId: trackingIdOf('1', 2),
                contentType: 'episode',
                seriesXtreamId: 30001,
                seasonNumber: 1,
                episodeNumber: 2,
                positionSeconds: 300,
                durationSeconds: 1800,
            } satisfies PlaybackPositionData,
        ]);
        await stabilize();
        seriesResumeTarget.set({
            seriesXtreamId: 30001,
            contentXtreamId: trackingIdOf('1', 2),
            seasonNumber: 1,
            episodeNumber: 2,
        });

        await settle();

        expect(resolveVodPlayback).toHaveBeenCalledTimes(1);
        expect(resolveVodPlayback).toHaveBeenCalledWith(
            '/media/file_30001.mpg',
            'Regular Series',
            'poster.jpg',
            2,
            trackingIdOf('1', 2),
            300
        );
        expect(openResolvedPlayback).toHaveBeenCalledTimes(1);

        // One-shot: further change detection never replays the handoff.
        await settle();
        expect(resolveVodPlayback).toHaveBeenCalledTimes(1);
    });

    it('ignores a handoff that names another series', async () => {
        seriesResumeTarget.set({
            seriesXtreamId: 777,
            contentXtreamId: 1,
            seasonNumber: 1,
            episodeNumber: 1,
        });

        await settle();

        expect(resolveVodPlayback).not.toHaveBeenCalled();
    });

    it('does nothing when the positions read failed, so the episode never restarts from zero', async () => {
        getSeriesPlaybackPositions.mockRejectedValue(new Error('db down'));
        seriesResumeTarget.set({
            seriesXtreamId: 30001,
            contentXtreamId: 1,
            seasonNumber: 1,
            episodeNumber: 2,
        });

        await settle();

        expect(resolveVodPlayback).not.toHaveBeenCalled();
    });

    it('retries the lazy season once after a transient portal failure', async () => {
        // A failed fetch leaves the season unloaded, so the handoff would
        // otherwise be stranded for the lifetime of this detail host.
        selectedContentType.set('vod');
        selectedItem.set({
            id: '50001',
            is_series: true,
            info: { name: 'VOD Flagged Series', movie_image: 'vod.jpg' },
        });
        serialSeasons.set([]);
        vodSeasons.set([
            {
                id: 'season-1',
                video_id: '50001',
                season_number: '1',
                name: 'Season 1',
            },
        ]);
        fetchVodSeriesEpisodes
            .mockRejectedValueOnce(new Error('portal down'))
            .mockResolvedValue([
                { id: 'episode-1', series_number: 1, name: 'Pilot' },
                { id: 'episode-2', series_number: 2, name: 'Second' },
            ]);
        getSeriesPlaybackPositions.mockResolvedValue([
            {
                playlistId: 'stalker-1',
                contentXtreamId: 123_456,
                contentType: 'episode',
                seriesXtreamId: 50001,
                seasonNumber: 1,
                episodeNumber: 2,
                positionSeconds: 90,
                durationSeconds: 1500,
            } satisfies PlaybackPositionData,
        ]);
        seriesResumeTarget.set({
            seriesXtreamId: 50001,
            contentXtreamId: 123_456,
            seasonNumber: 1,
            episodeNumber: 2,
        });

        await settle();
        await settle();
        await settle();

        expect(fetchVodSeriesEpisodes).toHaveBeenCalledTimes(2);
        expect(resolveVodPlayback).toHaveBeenCalledTimes(1);
        expect(resolveVodPlayback).toHaveBeenCalledWith(
            '/media/file_episode-2.mpg',
            'VOD Flagged Series - Second',
            'vod.jpg',
            2,
            trackingIdOf('1', 2),
            90
        );
    });

    it('stops asking the portal after the bounded retry also fails', async () => {
        selectedContentType.set('vod');
        selectedItem.set({
            id: '50001',
            is_series: true,
            info: { name: 'VOD Flagged Series', movie_image: 'vod.jpg' },
        });
        serialSeasons.set([]);
        vodSeasons.set([
            {
                id: 'season-1',
                video_id: '50001',
                season_number: '1',
                name: 'Season 1',
            },
        ]);
        fetchVodSeriesEpisodes.mockRejectedValue(new Error('portal down'));
        getSeriesPlaybackPositions.mockResolvedValue([
            {
                playlistId: 'stalker-1',
                contentXtreamId: 123_456,
                contentType: 'episode',
                seriesXtreamId: 50001,
                seasonNumber: 1,
                episodeNumber: 2,
                positionSeconds: 90,
                durationSeconds: 1500,
            } satisfies PlaybackPositionData,
        ]);
        seriesResumeTarget.set({
            seriesXtreamId: 50001,
            contentXtreamId: 123_456,
            seasonNumber: 1,
            episodeNumber: 2,
        });

        await settle();
        await settle();
        await settle();
        await settle();

        // Bounded: a portal that is simply down is asked twice, not forever.
        expect(fetchVodSeriesEpisodes).toHaveBeenCalledTimes(2);
        expect(resolveVodPlayback).not.toHaveBeenCalled();
    });

    it('hydrates the lazy VOD season the handoff lives in, then resumes its episode', async () => {
        selectedContentType.set('vod');
        selectedItem.set({
            id: '50001',
            is_series: true,
            info: { name: 'VOD Flagged Series', movie_image: 'vod.jpg' },
        });
        serialSeasons.set([]);
        vodSeasons.set([
            {
                id: 'season-1',
                video_id: '50001',
                season_number: '1',
                name: 'Season 1',
            },
        ]);
        fetchVodSeriesEpisodes.mockResolvedValue([
            { id: 'episode-1', series_number: 1, name: 'Pilot' },
            { id: 'episode-2', series_number: 2, name: 'Second' },
        ]);
        // A pre-scope row: its id matches no minted tracking id, so the
        // episode is found by coordinates and the offset still comes from
        // the row the dashboard card was built from.
        getSeriesPlaybackPositions.mockResolvedValue([
            {
                playlistId: 'stalker-1',
                contentXtreamId: 123_456,
                contentType: 'episode',
                seriesXtreamId: 50001,
                seasonNumber: 1,
                episodeNumber: 2,
                positionSeconds: 90,
                durationSeconds: 1500,
            } satisfies PlaybackPositionData,
        ]);
        seriesResumeTarget.set({
            seriesXtreamId: 50001,
            contentXtreamId: 123_456,
            seasonNumber: 1,
            episodeNumber: 2,
        });

        await settle();
        await settle();

        expect(fetchVodSeriesEpisodes).toHaveBeenCalledWith(
            '50001',
            'season-1',
            expect.any(Function)
        );
        expect(resolveVodPlayback).toHaveBeenCalledTimes(1);
        expect(resolveVodPlayback).toHaveBeenCalledWith(
            '/media/file_episode-2.mpg',
            'VOD Flagged Series - Second',
            'vod.jpg',
            2,
            trackingIdOf('1', 2),
            90
        );
    });

    it('resumes the episode just played inline ahead of one watched earlier', async () => {
        // The stored row carries SQLite's write time; the page's own tick
        // carries none, yet it is the newest activity: the quick start must
        // resume it, not go on from the episode watched before.
        getSeriesPlaybackPositions.mockImplementation(async () => [
            {
                playlistId: 'stalker-1',
                contentXtreamId: trackingIdOf('1', 2),
                contentType: 'episode',
                seriesXtreamId: 30001,
                seasonNumber: 1,
                episodeNumber: 2,
                positionSeconds: 1750,
                durationSeconds: 1800,
                updatedAt: '2026-10-03 08:00:00',
            } satisfies PlaybackPositionData,
        ]);
        await stabilize();
        await settle();
        expect(fixture.componentInstance.quickStartAction()?.action?.kind).toBe(
            SERIES_QUICK_START_ACTION_KIND.PlayNext
        );

        fixture.componentInstance.inlinePlayback.set({
            streamUrl: 'https://resolved.example/episode.mpg',
            title: 'Regular Series',
            thumbnail: 'poster.jpg',
            contentInfo: {
                playlistId: 'stalker-1',
                contentXtreamId: trackingIdOf('1', 1),
                contentType: 'episode',
                seriesXtreamId: 30001,
                seasonNumber: 1,
                episodeNumber: 1,
            },
        } as ResolvedPortalPlayback);
        fixture.componentInstance.handleInlineTimeUpdate({
            currentTime: 600,
            duration: 1800,
        });
        await settle();

        expect(
            fixture.componentInstance
                .episodePlaybackPositions()
                .get(trackingIdOf('1', 1))?.updatedAt
        ).toMatch(/^\d{4}-\d{2}-\d{2}T/);
        const quickStart = fixture.componentInstance.quickStartAction()?.action;
        expect(quickStart?.kind).toBe(SERIES_QUICK_START_ACTION_KIND.Resume);
        expect(Number(quickStart?.episode.episode_num)).toBe(1);
    });

    it.each(['saved', 'failed'] as const)(
        'protects the episode resume point when the next position write is %s',
        async (outcome) => {
            await stabilize();
            await settle();
            const episodeId = trackingIdOf('1', 1);
            fixture.componentInstance.inlinePlayback.set({
                streamUrl: 'https://resolved.example/episode.mpg',
                title: 'Regular Series',
                thumbnail: 'poster.jpg',
                startTime: 1200,
                contentInfo: {
                    playlistId: 'stalker-1',
                    contentXtreamId: episodeId,
                    contentType: 'episode',
                    seriesXtreamId: 30001,
                    seasonNumber: 1,
                    episodeNumber: 1,
                },
            } as ResolvedPortalPlayback);
            const saved = () =>
                fixture.componentInstance
                    .episodePlaybackPositions()
                    .get(episodeId)?.positionSeconds;

            fixture.componentInstance.handleInlineTimeUpdate({
                currentTime: 0.4,
                duration: 1800,
            });
            await settle();
            expect(saved()).toBeUndefined();
            expect(savePlaybackPositionOrThrow).not.toHaveBeenCalled();

            if (outcome === 'failed') {
                savePlaybackPositionOrThrow.mockRejectedValueOnce(
                    new Error('Synthetic storage failure')
                );
            }
            fixture.componentInstance.handleInlineTimeUpdate({
                currentTime: 1201,
                duration: 1800,
            });
            await settle();
            expect(savePlaybackPositionOrThrow).toHaveBeenCalledWith(
                'stalker-1',
                expect.objectContaining({ positionSeconds: 1201 })
            );
            expect(saved()).toBe(outcome === 'saved' ? 1201 : undefined);
        }
    );
});
