import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { SeriesResumeTarget } from '@iptvnator/portal/shared/util';
import type { ResolvedPortalPlayback } from '@iptvnator/shared/interfaces';
import { MiniPlayerService } from '@iptvnator/ui/playback/mini-player';
import {
    injectStalkerSeriesResumeTarget,
    miniPlayerSeriesResumeTarget,
} from './stalker-series-mini-player-resume';
import {
    STALKER_SERIES_RESUME_TARGET,
    canResumeStalkerSeries,
    stalkerSeriesResumeKey,
} from './stalker-series-resume';

const resumeFromMiniPlayer = jest.fn();
jest.mock('@iptvnator/ui/playback/mini-player', () => ({
    MiniPlayerService: class {},
    resumeFromMiniPlayer: (...args: unknown[]) => resumeFromMiniPlayer(...args),
}));

function playing(contentInfo: unknown): ResolvedPortalPlayback {
    return {
        streamUrl: 'http://provider.test/episode.mp4',
        title: 'Episode',
        contentInfo,
    } as ResolvedPortalPlayback;
}

describe('miniPlayerSeriesResumeTarget', () => {
    it('names the episode the mini player plays', () => {
        expect(
            miniPlayerSeriesResumeTarget(
                playing({
                    contentType: 'episode',
                    playlistId: 'p1',
                    seriesXtreamId: 40,
                    contentXtreamId: 4012,
                    seasonNumber: 2,
                    episodeNumber: 3,
                }),
                25,
                1
            )
        ).toEqual({
            seriesXtreamId: 40,
            contentXtreamId: 4012,
            seasonNumber: 2,
            episodeNumber: 3,
        });
    });

    it('has no target for a movie, a channel or nothing', () => {
        expect(miniPlayerSeriesResumeTarget(null, 0, 1)).toBeNull();
        expect(
            miniPlayerSeriesResumeTarget(playing(undefined), 0, 1)
        ).toBeNull();
        expect(
            miniPlayerSeriesResumeTarget(
                playing({ contentType: 'vod', contentXtreamId: 5 }),
                0,
                1
            )
        ).toBeNull();
    });

    it('has no target for an episode without its series', () => {
        expect(
            miniPlayerSeriesResumeTarget(
                playing({ contentType: 'episode', contentXtreamId: 5 }),
                0,
                1
            )
        ).toBeNull();
    });
});

describe('injectStalkerSeriesResumeTarget', () => {
    it('prefers the episode of the mini player over the host handoff', () => {
        const handoffTarget: SeriesResumeTarget = {
            seriesXtreamId: 40,
            contentXtreamId: 4001,
            seasonNumber: 1,
            episodeNumber: 1,
        };
        const handoff = signal<SeriesResumeTarget | null>(handoffTarget);
        const session = signal<{ key: string } | null>({ key: 'first' });
        TestBed.configureTestingModule({
            providers: [
                { provide: MiniPlayerService, useValue: { session } },
                { provide: STALKER_SERIES_RESUME_TARGET, useValue: handoff },
            ],
        });
        const target = TestBed.runInInjectionContext(() =>
            injectStalkerSeriesResumeTarget()
        );
        const [ready, start] = resumeFromMiniPlayer.mock.calls.at(-1) as [
            (playback: ResolvedPortalPlayback) => boolean,
            (playback: ResolvedPortalPlayback, position: number) => void,
        ];

        const episode = playing({
            contentType: 'episode',
            playlistId: 'p1',
            seriesXtreamId: 0,
            contentXtreamId: 4012,
            activityIdentity: {
                provider: 'stalker',
                kind: 'episode',
                mode: 'lazy',
                seriesId: '40:2',
                id: 'episode-3',
                seasonKey: '2',
                episodeNumber: 3,
            },
        });
        expect(ready(playing({ contentType: 'vod' }))).toBe(false);
        expect(ready(episode)).toBe(true);
        expect(target()).toEqual(handoffTarget);

        const readTarget = () => {
            const value = target();
            if (!value) throw new Error('Missing episode resume target');
            return value;
        };
        start(episode, 95);
        const first = readTarget();
        expect(first.miniPlayer).toMatchObject({
            playlistId: 'p1',
            positionSeconds: 95,
            identity: episode.contentInfo?.activityIdentity,
        });
        const positions = {
            seriesPositionsLoadedKey: signal(null),
            seriesPositionsKey: jest.fn(),
        };
        expect(canResumeStalkerSeries(first, 'p1', '40:2', positions)).toBe(
            true
        );
        expect(canResumeStalkerSeries(first, 'p2', '40:2', positions)).toBe(
            false
        );
        expect(canResumeStalkerSeries(first, 'p1', '40:1', positions)).toBe(
            false
        );

        // Another click on Return can retry a failed link for this episode.
        start(episode, 112);
        expect(stalkerSeriesResumeKey('p1', readTarget())).not.toBe(
            stalkerSeriesResumeKey('p1', first)
        );

        session.set({ key: 'next' });
        expect(target()).toBeNull();
        start(episode, 118);
        expect(target()?.miniPlayer?.positionSeconds).toBe(118);
        session.set(null);
        expect(target()).toBeNull();
    });
});
