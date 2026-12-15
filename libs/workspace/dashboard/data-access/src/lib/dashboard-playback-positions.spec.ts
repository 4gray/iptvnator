import type { UnifiedCollectionItem } from '@iptvnator/portal/shared/util';
import type {
    PlaybackPositionData,
    XtreamSerieEpisode,
} from '@iptvnator/shared/interfaces';
import {
    loadDashboardPlaybackPositions,
    seriesPlaybackPositionMapKey,
} from './dashboard-playback-positions';
import { classifyDashboardSeries } from './dashboard-series-continuation.util';
import { createDashboardSeriesEpisodesRequest } from './dashboard-series-episodes-request';

const item: UnifiedCollectionItem = {
    uid: 'lazy-42',
    name: 'Fixture series',
    playlistId: 'fixture',
    playlistName: 'Fixture',
    sourceType: 'stalker',
    contentType: 'series',
    stalkerId: '42',
    stalkerItem: { id: 42, is_series: 1, category_id: 'vod' },
};
const legacy: PlaybackPositionData = {
    contentXtreamId: 502,
    contentType: 'episode',
    seriesXtreamId: 42,
    seasonNumber: 1,
    episodeNumber: 2,
    positionSeconds: 100,
    durationSeconds: 100,
    updatedAt: '2026-01-02T00:00:00Z',
};
const first = { ...legacy, contentXtreamId: 1001, episodeNumber: 1 };
const reset = {
    ...legacy,
    contentXtreamId: 1002,
    positionSeconds: 0,
    durationSeconds: 0,
};

describe('dashboard progress for legacy Stalker episodes', () => {
    it('uses the reset-aware series read before crediting a legacy watched alias', async () => {
        const getSeriesPlaybackPositions = jest
            .fn()
            .mockResolvedValue([first, legacy, reset]);
        const maps = await loadDashboardPlaybackPositions(
            {
                getAllPlaybackPositions: async () => [first, legacy],
                getSeriesPlaybackPositions,
            },
            ['fixture'],
            [item]
        );
        const request = createDashboardSeriesEpisodesRequest(
            item,
            {
                _id: 'fixture',
                title: 'Fixture',
                count: 0,
                importDate: '',
                autoRefresh: false,
                portalUrl: 'https://portal.example.test',
                macAddress: '02:00:00:00:00:01',
            },
            42
        );
        if (!request) throw new Error('Expected series request');
        const result = classifyDashboardSeries({
            request,
            newest: legacy,
            positions:
                maps.episodesBySeries.get(
                    seriesPlaybackPositionMapKey('fixture', 42)
                ) ?? [],
            episodes: {
                status: 'loaded',
                seasons: {
                    '1': [
                        { id: '1001', season: 1, episode_num: 1 },
                        {
                            id: '1002',
                            season: 1,
                            episode_num: 2,
                            legacyTrackingId: 502,
                        },
                    ] as XtreamSerieEpisode[],
                },
            },
        });
        expect(result.fullyWatched).toBe(false);
        expect(result.continuation).toMatchObject({
            kind: 'continue',
            position: { contentXtreamId: 1002 },
        });
        expect(getSeriesPlaybackPositions).toHaveBeenCalledTimes(1);
        expect(getSeriesPlaybackPositions).toHaveBeenCalledWith('fixture', 42);
    });
    it('retains a later reset for reconciliation but keeps the last played episode for next-up', async () => {
        const laterReset = {
            ...reset,
            contentXtreamId: 1003,
            episodeNumber: 3,
            updatedAt: '2026-01-03T00:00:00Z',
        };
        const maps = await loadDashboardPlaybackPositions(
            {
                getAllPlaybackPositions: async () => [first],
                getSeriesPlaybackPositions: async () => [first, laterReset],
            },
            ['fixture'],
            [item]
        );
        const key = seriesPlaybackPositionMapKey('fixture', 42);
        expect(maps.episodesBySeries.get(key)).toEqual([first, laterReset]);
        expect(maps.newestBySeries.get(key)).toEqual(first);
    });

    it('does not expose reset-only series as recently played', async () => {
        const maps = await loadDashboardPlaybackPositions(
            {
                getAllPlaybackPositions: async () => [reset],
                getSeriesPlaybackPositions: async () => [reset],
            },
            ['fixture'],
            [item]
        );
        expect(
            maps.episodesBySeries.get(
                seriesPlaybackPositionMapKey('fixture', 42)
            )
        ).toEqual([reset]);
        expect(maps.newestBySeries.size).toBe(0);
    });

    it.each([{ durationSeconds: undefined }, { watched: true }])(
        'preserves a zero-position launch or explicit watched mark as activity (%j)',
        async (fields) => {
            const activity = { ...reset, ...fields };
            const maps = await loadDashboardPlaybackPositions(
                {
                    getAllPlaybackPositions: async () => [activity],
                    getSeriesPlaybackPositions: async () => [activity],
                },
                ['fixture'],
                [item]
            );
            expect(
                maps.newestBySeries.get(
                    seriesPlaybackPositionMapKey('fixture', 42)
                )
            ).toEqual(activity);
        }
    );

    it('does not fall back to watched aliases when the reset-aware read fails', async () => {
        const maps = await loadDashboardPlaybackPositions(
            {
                getAllPlaybackPositions: async () => [first, legacy],
                getSeriesPlaybackPositions: async () => {
                    throw new Error('Synthetic read failure');
                },
            },
            ['fixture'],
            [item, item]
        );
        expect(maps.episodesBySeries.size).toBe(0);
    });

    it('keeps Xtream and regular Stalker on the bulk read', async () => {
        const getSeriesPlaybackPositions = jest.fn();
        const maps = await loadDashboardPlaybackPositions(
            {
                getAllPlaybackPositions: async () => [first, legacy],
                getSeriesPlaybackPositions,
            },
            ['fixture'],
            [
                { ...item, sourceType: 'xtream', xtreamId: 42 },
                { ...item, stalkerItem: { id: 42, category_id: 'series' } },
            ]
        );
        expect(
            maps.episodesBySeries.get(
                seriesPlaybackPositionMapKey('fixture', 42)
            )
        ).toEqual([first, legacy]);
        expect(getSeriesPlaybackPositions).not.toHaveBeenCalled();
    });
});
