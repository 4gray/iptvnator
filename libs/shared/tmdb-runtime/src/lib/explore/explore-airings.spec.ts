import {
    currentExploreAirings,
    exploreAiringLabel,
    exploreAiringQueries,
    isExploreAiringLive,
    toExploreAirings,
} from './explore-airings';
import type { ExploreNode } from './explore-graph';

const node = (
    key: string,
    title: string,
    originalTitle?: string
): ExploreNode => ({
    key,
    kind: key.startsWith('person') ? 'person' : 'movie',
    tmdbId: 1,
    title,
    originalTitle,
    year: null,
    imageUrl: null,
});

describe('Explore airings', () => {
    it('asks for title nodes once, with distinct aliases', () => {
        expect(
            exploreAiringQueries([
                node('movie:1', 'Бумажные фонари', 'Paper Lanterns'),
                node('movie:1', 'Бумажные фонари'),
                node('movie:2', 'Glass Harbour', 'Glass Harbour'),
                node('person:3', 'Mara Velde'),
            ])
        ).toEqual([
            { key: 'movie:1', titles: ['Бумажные фонари', 'Paper Lanterns'] },
            { key: 'movie:2', titles: ['Glass Harbour'] },
        ]);
    });

    it('sends the release year so one-word titles can be confirmed', () => {
        expect(
            exploreAiringQueries([{ ...node('movie:4', 'Detour'), year: 2031 }])
        ).toEqual([{ key: 'movie:4', titles: ['Detour'], year: 2031 }]);
    });

    it('turns the bridge answer into sorted airings and drops broken rows', () => {
        const airings = toExploreAirings({
            'movie:1': [
                {
                    title: 'Signal Fire',
                    start: '2026-12-08T20:00:00Z',
                    stop: '2026-12-08T22:00:00Z',
                    channelId: 'b',
                    channelName: 'B',
                    channelIcon: null,
                    stream: null,
                },
                {
                    title: 'Signal Fire',
                    start: '2026-12-08T10:00:00Z',
                    stop: '2026-12-08T12:00:00Z',
                    channelId: 'a',
                    channelName: 'A',
                    channelIcon: null,
                    stream: null,
                },
                {
                    title: 'Signal Fire',
                    start: 'not a date',
                    stop: '2026-12-08T12:00:00Z',
                    channelId: 'c',
                    channelName: 'C',
                    channelIcon: null,
                    stream: null,
                },
            ],
        });
        expect(airings.get('movie:1')?.map((a) => a.channelName)).toEqual([
            'A',
            'B',
        ]);
    });

    it('labels live, today, tomorrow and later airings', () => {
        const now = new Date(2026, 11, 8, 18, 0).getTime();
        const at = (day: number, hour: number) =>
            new Date(2026, 11, day, hour, 0).getTime();
        const live = { startMs: at(8, 17), stopMs: at(8, 19) };
        expect(isExploreAiringLive(live, now)).toBe(true);
        expect(exploreAiringLabel(live, now, 'en-GB')).toEqual({
            key: 'EXPLORE.ON_AIR.NOW_UNTIL',
            params: { time: '19:00' },
        });
        expect(
            exploreAiringLabel(
                { startMs: at(8, 21), stopMs: at(8, 23) },
                now,
                'en-GB'
            ).key
        ).toBe('EXPLORE.ON_AIR.TODAY_AT');
        expect(
            exploreAiringLabel(
                { startMs: at(9, 1), stopMs: at(9, 3) },
                now,
                'en-GB'
            ).key
        ).toBe('EXPLORE.ON_AIR.TOMORROW_AT');
        expect(
            exploreAiringLabel(
                { startMs: at(10, 9), stopMs: at(10, 11) },
                now,
                'en-GB'
            )
        ).toMatchObject({ key: 'EXPLORE.ON_AIR.DAY_AT' });
    });
});

describe('currentExploreAirings', () => {
    const airing = (startMs: number, stopMs: number) => ({
        title: 'Glass Harbour',
        startMs,
        stopMs,
        channelName: 'Harbour One',
        channelIcon: null,
        stream: null,
    });

    it('drops ended airings so the next one leads, and empty nodes', () => {
        const airings = new Map([
            ['movie:1', [airing(0, 100), airing(200, 300)]],
            ['movie:2', [airing(0, 100)]],
        ]);

        const current = currentExploreAirings(airings, 100);

        expect(current.get('movie:1')).toEqual([airing(200, 300)]);
        expect(current.has('movie:2')).toBe(false);
    });
});
