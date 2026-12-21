import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { SeriesResumeTarget } from '@iptvnator/portal/shared/util';
import type { ResolvedPortalPlayback } from '@iptvnator/shared/interfaces';
import {
    injectStalkerSeriesResumeTarget,
    miniPlayerSeriesResumeTarget,
} from './stalker-series-mini-player-resume';
import { STALKER_SERIES_RESUME_TARGET } from './stalker-series-resume';

const resumeFromMiniPlayer = jest.fn();
jest.mock('@iptvnator/ui/playback/mini-player', () => ({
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
                })
            )
        ).toEqual({
            seriesXtreamId: 40,
            contentXtreamId: 4012,
            seasonNumber: 2,
            episodeNumber: 3,
        });
    });

    it('has no target for a movie, a channel or nothing', () => {
        expect(miniPlayerSeriesResumeTarget(null)).toBeNull();
        expect(miniPlayerSeriesResumeTarget(playing(undefined))).toBeNull();
        expect(
            miniPlayerSeriesResumeTarget(
                playing({ contentType: 'vod', contentXtreamId: 5 })
            )
        ).toBeNull();
    });

    it('has no target for an episode without its series', () => {
        expect(
            miniPlayerSeriesResumeTarget(
                playing({ contentType: 'episode', contentXtreamId: 5 })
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
        TestBed.configureTestingModule({
            providers: [
                { provide: STALKER_SERIES_RESUME_TARGET, useValue: handoff },
            ],
        });
        const target = TestBed.runInInjectionContext(() =>
            injectStalkerSeriesResumeTarget()
        );
        const [ready, start] = resumeFromMiniPlayer.mock.calls.at(-1) as [
            () => boolean,
            (playing: ResolvedPortalPlayback | null) => void,
        ];

        expect(ready()).toBe(true);
        expect(target()).toEqual(handoffTarget);

        start(
            playing({
                contentType: 'episode',
                seriesXtreamId: 40,
                contentXtreamId: 4012,
            })
        );
        expect(target()).toEqual({
            seriesXtreamId: 40,
            contentXtreamId: 4012,
            seasonNumber: 0,
            episodeNumber: 0,
        });
    });
});
