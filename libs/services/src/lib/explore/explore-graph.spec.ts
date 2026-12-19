import type {
    TmdbMovieDetails,
    TmdbPersonDetails,
    TmdbTvDetails,
} from '@iptvnator/shared/tmdb';
import {
    balanceExploreLinks,
    buildMovieExploreGraph,
    buildPersonExploreGraph,
    buildTvExploreGraph,
    ExploreLink,
    parseExploreNodeKey,
} from './explore-graph';

// Synthetic titles and people only.
const movie: TmdbMovieDetails = {
    id: 10,
    title: 'Northern Route',
    original_title: 'Nordlig Rutt',
    release_date: '2019-03-01',
    overview: 'A detective follows a ferry line.',
    poster_path: '/route.jpg',
    credits: {
        cast: [
            { id: 2, name: 'Mark Oren', character: 'Inspector', order: 1 },
            { id: 1, name: 'Anna Vell', character: 'Captain', order: 0 },
            { name: 'No Id' },
        ],
        crew: [
            { id: 3, name: 'Irene Dorn', job: 'Director' },
            { id: 4, name: 'Sound Person', job: 'Sound' },
        ],
    },
    recommendations: {
        results: [
            { id: 20, title: 'Quiet Harbour', release_date: '2021-01-01' },
            { id: 21, name: 'Polar Station', first_air_date: '2022-05-05' },
        ],
    },
};

describe('parseExploreNodeKey', () => {
    it('accepts movie, tv and person keys only', () => {
        expect(parseExploreNodeKey('movie:603')).toEqual({
            kind: 'movie',
            tmdbId: 603,
        });
        expect(parseExploreNodeKey('person:7')?.kind).toBe('person');
        expect(parseExploreNodeKey('movie:0')).toBeNull();
        expect(parseExploreNodeKey('channel:1')).toBeNull();
        expect(parseExploreNodeKey(undefined)).toBeNull();
    });
});

describe('balanceExploreLinks', () => {
    const link = (key: string): ExploreLink => ({
        relation: 'cast',
        node: {
            key,
            kind: 'person',
            tmdbId: 1,
            title: key,
            year: null,
            imageUrl: null,
        },
    });

    it('takes from every group in turn and skips duplicates', () => {
        const picked = balanceExploreLinks(
            [
                [link('a'), link('b'), link('c')],
                [link('x'), link('a'), link('y')],
            ],
            4
        );
        expect(picked.map((item) => item.node.key)).toEqual([
            'a',
            'x',
            'b',
            'y',
        ]);
    });
});

describe('buildMovieExploreGraph', () => {
    it('puts billed cast, the director and similar titles on the ring', () => {
        const graph = buildMovieExploreGraph(movie, 12);
        expect(graph.centre).toMatchObject({
            key: 'movie:10',
            title: 'Northern Route',
            originalTitle: 'Nordlig Rutt',
            year: 2019,
            overview: 'A detective follows a ferry line.',
        });
        expect(graph.centre.imageUrl).toContain('/route.jpg');
        expect(
            graph.links.map((link) => [link.relation, link.node.key])
        ).toEqual([
            ['cast', 'person:1'],
            ['director', 'person:3'],
            ['similar', 'movie:20'],
            ['cast', 'person:2'],
            ['similar', 'movie:21'],
        ]);
        expect(graph.links[0].node.detail).toBe('Captain');
    });

    it('respects the link limit', () => {
        expect(buildMovieExploreGraph(movie, 2).links).toHaveLength(2);
    });
});

describe('buildTvExploreGraph', () => {
    it('prefers the series-wide cast and lists creators', () => {
        const series: TmdbTvDetails = {
            id: 30,
            name: 'Polar Station',
            first_air_date: '2022-05-05',
            aggregate_credits: {
                cast: [
                    {
                        id: 5,
                        name: 'Leo Saar',
                        order: 0,
                        roles: [{ character: 'Engineer' }],
                    },
                ],
            },
            credits: { cast: [{ id: 6, name: 'Latest Season Only' }] },
            created_by: [{ id: 7, name: 'Creator One' }],
        };
        const graph = buildTvExploreGraph(series, 12);
        expect(graph.centre.key).toBe('tv:30');
        expect(
            graph.links.map((link) => [link.relation, link.node.key])
        ).toEqual([
            ['cast', 'person:5'],
            ['creator', 'person:7'],
        ]);
        expect(graph.links[0].node.detail).toBe('Engineer');
    });
});

describe('buildPersonExploreGraph', () => {
    it('leaves out talk, news and reality guest spots and Self roles', () => {
        const person: TmdbPersonDetails = {
            id: 1,
            name: 'Anna Vell',
            combined_credits: {
                cast: [
                    {
                        id: 30,
                        media_type: 'movie',
                        title: 'Real Role',
                        character: 'Mara',
                    },
                    {
                        id: 31,
                        media_type: 'tv',
                        name: 'Late Couch',
                        genre_ids: [10767],
                        character: '',
                    },
                    {
                        id: 32,
                        media_type: 'tv',
                        name: 'Morning Desk',
                        genre_ids: [10763],
                    },
                    {
                        id: 33,
                        media_type: 'tv',
                        name: 'House Swap',
                        genre_ids: [10764, 35],
                    },
                    {
                        id: 34,
                        media_type: 'movie',
                        title: 'Making Of',
                        character: 'Self - Host',
                    },
                    {
                        id: 35,
                        media_type: 'movie',
                        title: 'Herself Again',
                        character: 'Herself',
                    },
                ],
            },
        };
        const graph = buildPersonExploreGraph(person, 12);
        expect(graph.links.map((link) => link.node.key)).toEqual(['movie:30']);
        expect(graph.filmography?.map((link) => link.node.key)).toEqual([
            'movie:30',
        ]);
    });

    it('orders credits by fame and keeps directing separate', () => {
        const person: TmdbPersonDetails = {
            id: 1,
            name: 'Anna Vell',
            biography: 'An actor and director.',
            combined_credits: {
                cast: [
                    {
                        id: 20,
                        media_type: 'movie',
                        title: 'Small Part',
                        vote_count: 5,
                    },
                    {
                        id: 21,
                        media_type: 'tv',
                        name: 'Big Show',
                        vote_count: 900,
                    },
                ],
                crew: [
                    {
                        id: 22,
                        media_type: 'movie',
                        title: 'Her Film',
                        job: 'Director',
                    },
                    {
                        id: 23,
                        media_type: 'movie',
                        title: 'Edited',
                        job: 'Editor',
                    },
                ],
            },
        };
        const graph = buildPersonExploreGraph(person, 12);
        expect(graph.centre).toMatchObject({
            key: 'person:1',
            kind: 'person',
            overview: 'An actor and director.',
        });
        expect(
            graph.links.map((link) => [link.relation, link.node.key])
        ).toEqual([
            ['acted-in', 'tv:21'],
            ['directed', 'movie:22'],
            ['acted-in', 'movie:20'],
        ]);
    });

    it('lists the whole filmography newest first for the panel', () => {
        const graph = buildPersonExploreGraph(
            {
                id: 1,
                name: 'Anna Vell',
                combined_credits: {
                    cast: [
                        {
                            id: 20,
                            media_type: 'movie',
                            title: 'Small Part',
                            character: 'Clerk',
                            release_date: '2015-01-01',
                        },
                        {
                            id: 21,
                            media_type: 'tv',
                            name: 'Big Show',
                            first_air_date: '2022-01-01',
                        },
                    ],
                    crew: [
                        {
                            id: 22,
                            media_type: 'movie',
                            title: 'Her Film',
                            job: 'Director',
                            release_date: '2018-01-01',
                        },
                    ],
                },
            },
            1
        );
        expect(graph.links).toHaveLength(1);
        expect(
            graph.filmography?.map((link) => [
                link.relation,
                link.node.key,
                link.node.year,
            ])
        ).toEqual([
            ['acted-in', 'tv:21', 2022],
            ['directed', 'movie:22', 2018],
            ['acted-in', 'movie:20', 2015],
        ]);
        expect(graph.filmography?.[2].node.detail).toBe('Clerk');
    });
});
