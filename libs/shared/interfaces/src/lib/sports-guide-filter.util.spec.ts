import {
    filterSportsMatches,
    sportsAirCounts,
} from './sports-guide-filter.util';
import type {
    SportsBroadcastState,
    SportsGuideMatch,
} from './sports-guide.interface';

const MINUTE = 60_000;

function game(
    id: string,
    shows: [number, number, SportsBroadcastState][]
): SportsGuideMatch {
    return {
        id,
        title: `Home ${id} - Away ${id}`,
        sport: 'soccer',
        watch: 'live',
        state: shows[0][2],
        startMs: shows[0][0] * MINUTE,
        showings: shows.map(([start, stop, state]) => ({
            startMs: start * MINUTE,
            stopMs: stop * MINUTE,
            state,
            shows: [
                {
                    startMs: start * MINUTE,
                    stopMs: stop * MINUTE,
                    title: `Football. Home ${id} - Away ${id}`,
                    evidence: { state, reason: 'title' },
                    options: [
                        {
                            channelId: 'sample.one',
                            name: 'Sample Sport 1',
                            playlistId: 'p1',
                            playlistType: 'm3u',
                            itemId: '101',
                            via: 'tvg-id',
                        },
                    ],
                },
            ],
        })),
        channels: 1,
        sources: 1,
    } as SportsGuideMatch;
}

describe('sports live and replay sides', () => {
    const games = [
        game('a', [
            [0, 100, 'live'],
            [200, 300, 'replay'],
        ]),
        game('b', [[0, 100, 'likelyLive']]),
        game('c', [[0, 100, 'likelyReplay']]),
        game('d', [[0, 100, 'unknown']]),
    ];
    const ids = (air: 'live' | 'replay', nowMs: number) =>
        filterSportsMatches(games, { query: '', air }, '', nowMs).map(
            (item) => item.id
        );

    it('counts each side by the showing a row speaks about', () => {
        expect(sportsAirCounts(games, '', 50 * MINUTE)).toEqual({
            all: 4,
            live: 2,
            replay: 1,
        });
        expect(ids('live', 50 * MINUTE)).toEqual(['a', 'b']);
        expect(ids('replay', 50 * MINUTE)).toEqual(['c']);
    });

    it('moves a game to replays once its live showing is over', () => {
        expect(sportsAirCounts(games, '', 150 * MINUTE).replay).toBe(2);
        expect(ids('replay', 150 * MINUTE)).toEqual(['a', 'c']);
    });

    it('keeps a game the guide cannot tell apart on neither side', () => {
        expect(ids('live', 50 * MINUTE)).not.toContain('d');
        expect(ids('replay', 50 * MINUTE)).not.toContain('d');
        expect(sportsAirCounts([])).toEqual({ all: 0, live: 0, replay: 0 });
    });
});
