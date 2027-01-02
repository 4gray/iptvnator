import type { PlayerContentInfo } from '@iptvnator/shared/interfaces';
import {
    exactSeriesOrigin,
    sameEpisode,
    sameLaunchEpisode,
    sameSeries,
} from './external-episode-navigation-context';

const episode: PlayerContentInfo = {
    playlistId: 'source',
    contentType: 'episode',
    contentXtreamId: 11,
    seriesXtreamId: 40,
    seasonNumber: 1,
    episodeNumber: 1,
};
const stalker: PlayerContentInfo = {
    ...episode,
    seriesXtreamId: undefined,
    activityIdentity: {
        provider: 'stalker',
        kind: 'episode',
        mode: 'lazy',
        seriesId: 'series-40',
        id: 'episode-11',
        seasonKey: 'season-1',
        episodeNumber: 1,
    },
};

describe('external episode identity and retained page origin', () => {
    it('keeps Xtream episode navigation scoped to same source, series, episode and profile', () => {
        expect(sameSeries(episode, episode)).toBe(true);
        expect(sameEpisode(episode, episode)).toBe(true);
        expect(sameSeries(episode, { ...episode, contentXtreamId: 12 })).toBe(
            true
        );
        expect(sameEpisode(episode, { ...episode, episodeNumber: 2 })).toBe(
            false
        );
        expect(sameEpisode(episode, { ...episode, seasonNumber: 2 })).toBe(
            false
        );
        expect(sameEpisode(episode, { ...episode, contentXtreamId: 12 })).toBe(
            false
        );
        expect(
            sameSeries(episode, { ...episode, playlistId: 'different' })
        ).toBe(false);
        expect(sameSeries(episode, { ...episode, seriesXtreamId: 99 })).toBe(
            false
        );
        expect(
            sameSeries({ ...episode, seriesXtreamId: undefined }, episode)
        ).toBe(false);
        expect(sameSeries(episode, { ...episode, contentType: 'vod' })).toBe(
            false
        );
        expect(sameSeries({ ...episode, contentType: 'vod' }, episode)).toBe(
            false
        );
        expect(sameSeries(undefined, episode)).toBe(false);
        expect(sameEpisode(episode, undefined)).toBe(false);
        expect(
            sameLaunchEpisode(episode, { ...episode, personalScope: 'shared' })
        ).toBe(true);
        expect(
            sameLaunchEpisode(episode, {
                ...episode,
                personalScope: 'profile:11111111-1111-4111-8111-111111111111',
            })
        ).toBe(false);
    });

    it('requires the full Stalker provider identity rather than an overlapping numeric hint', () => {
        if (
            stalker.activityIdentity?.provider !== 'stalker' ||
            stalker.activityIdentity.kind !== 'episode'
        )
            throw new Error('Invalid fixture');
        const identity = stalker.activityIdentity;
        expect(sameSeries(stalker, stalker)).toBe(true);
        expect(sameEpisode(stalker, stalker)).toBe(true);
        expect(sameSeries(stalker, episode)).toBe(false);
        expect(sameSeries(episode, stalker)).toBe(false);
        expect(
            sameSeries(stalker, {
                ...stalker,
                activityIdentity: { ...identity, seriesId: 'another' },
            })
        ).toBe(false);
        for (const change of [
            { mode: 'regular' as const },
            { id: 'episode-12' },
            { seasonKey: 'season-2' },
            { episodeNumber: 2 },
        ]) {
            const other = {
                ...stalker,
                activityIdentity: { ...identity, ...change },
            };
            expect(sameSeries(stalker, other)).toBe(true);
            expect(sameEpisode(stalker, other)).toBe(false);
        }
    });

    it('recognizes exact saved collection context but rejects another source or item', () => {
        const item = {
            uid: 'xtream::source::series:40',
            name: 'Synthetic series',
            contentType: 'series',
            sourceType: 'xtream',
            playlistId: 'source',
            playlistName: 'Synthetic source',
            xtreamId: 40,
        };
        const origin = (candidate: Record<string, unknown>) => ({
            returnUrl: '/workspace/global-favorites',
            returnState: { openCollectionDetailItem: { item: candidate } },
        });
        expect(exactSeriesOrigin(origin(item), episode)).toBe(true);
        expect(
            exactSeriesOrigin(
                origin({ ...item, playlistId: 'different' }),
                episode
            )
        ).toBe(false);
        expect(
            exactSeriesOrigin(origin({ ...item, xtreamId: 99 }), episode)
        ).toBe(false);
        const row = {
            uid: 'stalker::source::series-40',
            name: 'Synthetic Stalker series',
            contentType: 'series',
            sourceType: 'stalker',
            playlistId: 'source',
            playlistName: 'Synthetic source',
            stalkerId: 'series-40',
        };
        expect(exactSeriesOrigin(origin(row), stalker)).toBe(true);
        expect(exactSeriesOrigin(origin(row), episode)).toBe(false);
        expect(
            exactSeriesOrigin(origin({ ...row, stalkerId: 'another' }), stalker)
        ).toBe(false);
        expect(exactSeriesOrigin(origin(item))).toBe(false);
        expect(
            exactSeriesOrigin(origin(item), { ...episode, contentType: 'vod' })
        ).toBe(false);
    });

    it('recognizes only the exact retained Stalker series or VOD detail', () => {
        const origin = {
            returnUrl: '/workspace/stalker/source/vod/12',
            returnState: { openStalkerItem: { id: 'series-40' } },
        };
        expect(exactSeriesOrigin(origin, stalker)).toBe(true);
        expect(
            exactSeriesOrigin(
                { ...origin, returnUrl: '/workspace/stalker/source/series/12' },
                stalker
            )
        ).toBe(true);
        expect(
            exactSeriesOrigin({ ...origin, returnState: null }, stalker)
        ).toBe(false);
        expect(
            exactSeriesOrigin(
                {
                    ...origin,
                    returnState: { openStalkerItem: { id: 'other' } },
                },
                stalker
            )
        ).toBe(false);
        expect(
            exactSeriesOrigin(
                { ...origin, returnUrl: '/workspace/stalker/other/vod/12' },
                stalker
            )
        ).toBe(false);
        expect(exactSeriesOrigin(origin, episode)).toBe(false);
    });
});
