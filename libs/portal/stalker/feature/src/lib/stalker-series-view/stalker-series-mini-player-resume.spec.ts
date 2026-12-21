import type { ResolvedPortalPlayback } from '@iptvnator/shared/interfaces';
import { miniPlayerSeriesResumeTarget } from './stalker-series-mini-player-resume';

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
