import { TestBed } from '@angular/core/testing';
import type { CatalogTitleMatch } from '@iptvnator/shared/interfaces';
import { CatalogTitleMatchService } from '@iptvnator/services/catalog-title-match';
import { TmdbApiService } from '../tmdb-api.service';
import { TmdbEnrichmentService } from '../tmdb-enrichment.service';
import { TmdbRuntimeService } from '../tmdb-runtime.service';
import { EXPLORE_FILTER_ALL, filterExploreLinks } from './explore-filter';
import type { ExploreLink, ExploreNode } from './explore-graph';
import { ExploreGraphService } from './explore-graph.service';
import {
    exploreStartPoints,
    indexKnownTitles,
    pickKnownTitle,
    type ExploreKnownTitle,
} from './explore-library';
import { mapExploreSearchResults } from './explore-search';

// Synthetic titles, people and sources only.
const node = (
    key: string,
    title: string,
    year: number | null = null,
    extra: Partial<ExploreNode> = {}
): ExploreNode => {
    const [kind, id] = key.split(':');
    return {
        key,
        kind: kind as ExploreNode['kind'],
        tmdbId: Number(id),
        title,
        year,
        imageUrl: null,
        ...extra,
    };
};

const known = (
    uid: string,
    title: string,
    extra: Partial<ExploreKnownTitle> = {}
): ExploreKnownTitle => ({
    uid,
    sourceType: 'stalker',
    type: 'movie',
    title,
    playlistId: 'p1',
    playlistName: 'Harbour Portal',
    imageUrl: null,
    year: null,
    ...extra,
});

describe('pickKnownTitle', () => {
    const index = indexKnownTitles([
        known('a', 'Northern Route'),
        known('b', 'Quiet Harbour 2021'),
        known('c', 'Polar Station', { type: 'series', sourceType: 'm3u' }),
        known('d', 'Glass Tide', { year: 2010 }),
    ]);

    it('matches a title whatever its source type', () => {
        expect(
            pickKnownTitle(node('movie:1', 'Northern Route', 2019), index)?.uid
        ).toBe('a');
        expect(pickKnownTitle(node('tv:2', 'Polar Station'), index)?.uid).toBe(
            'c'
        );
    });

    it('keeps movies and series apart, and never matches people', () => {
        expect(
            pickKnownTitle(node('movie:2', 'Polar Station'), index)
        ).toBeNull();
        expect(
            pickKnownTitle(node('person:3', 'Northern Route'), index)
        ).toBeNull();
    });

    it('accepts a year-tagged provider title only for a compatible year', () => {
        expect(
            pickKnownTitle(node('movie:4', 'Quiet Harbour', 2021), index)?.uid
        ).toBe('b');
        expect(
            pickKnownTitle(node('movie:5', 'Quiet Harbour', 1984), index)
        ).toBeNull();
    });

    it('falls back to the original title', () => {
        expect(
            pickKnownTitle(
                node('movie:6', 'Nordlig Rutt', 2019, {
                    originalTitle: 'Northern Route',
                }),
                index
            )?.uid
        ).toBe('a');
    });

    it('uses a stated release year to tell namesakes apart', () => {
        expect(
            pickKnownTitle(node('movie:77', 'Glass Tide', 2011), index)?.uid
        ).toBe('d');
        expect(
            pickKnownTitle(node('movie:78', 'Glass Tide', 1975), index)
        ).toBeNull();
    });
});

describe('exploreStartPoints', () => {
    it('lists watched titles newest first, once each, without favorites', () => {
        const points = exploreStartPoints([
            known('old', 'Northern Route', {
                viewedAt: '2026-01-01T10:00:00Z',
            }),
            known('fav', 'Never Watched'),
            known('new', 'Polar Station', {
                type: 'series',
                viewedAt: '2026-02-01T10:00:00Z',
            }),
            known('dup', 'Northern Route 2019', {
                viewedAt: '2026-01-15T10:00:00Z',
            }),
        ]);
        expect(points.map((point) => point.key)).toEqual(['new', 'dup']);
        expect(points[0]).toMatchObject({
            kind: 'tv',
            sourceName: 'Harbour Portal',
        });
    });
});

describe('exploreStartPoints adult titles', () => {
    it('skips adult VOD however the provider tags it', () => {
        const watched = { viewedAt: '2026-03-01T10:00:00Z' };
        const points = exploreStartPoints([
            known('a', '[XXX] Night Shift 4', watched),
            known('b', 'Erotica: Velvet Rooms', watched),
            known('c', 'Ночная эротика', watched),
            known('d', 'Adult Swim Classics 18+', watched),
            known('e', 'The Adultery Clause', watched),
            known('f', 'Paper Lanterns', watched),
        ]);
        expect(points.map((point) => point.key)).toEqual(['e', 'f']);
    });
});

describe('filterExploreLinks', () => {
    const links: ExploreLink[] = [
        { relation: 'cast', node: node('person:1', 'Anna Vell') },
        { relation: 'similar', node: node('movie:2', 'Quiet Harbour') },
        { relation: 'similar', node: node('tv:3', 'Polar Station') },
    ];
    const availability = new Map([
        [
            'movie:2',
            {
                sourceType: 'xtream' as const,
                playlistId: 'p',
                playlistName: 'P',
                catalog: null,
                knownUid: 'u',
            },
        ],
    ]);
    const airings = new Map([['tv:3', []]]);
    const keys = (scope: 'all' | 'library' | 'on-air', kind = 'all') =>
        filterExploreLinks(
            links,
            { scope, kind: kind as 'all' },
            availability,
            airings
        ).map((link) => link.node.key);

    it('keeps everything without a filter', () => {
        expect(
            filterExploreLinks(links, EXPLORE_FILTER_ALL, availability, airings)
        ).toHaveLength(3);
    });

    it('narrows to the library, to what is on air, and by kind', () => {
        expect(keys('library')).toEqual(['movie:2']);
        expect(keys('on-air')).toEqual(['tv:3']);
        expect(keys('all', 'person')).toEqual(['person:1']);
        expect(keys('library', 'tv')).toEqual([]);
    });
});

describe('mapExploreSearchResults', () => {
    it('maps titles and people, drops the rest and duplicates', () => {
        const nodes = mapExploreSearchResults([
            {
                id: 2,
                media_type: 'movie',
                title: 'Quiet Harbour',
                release_date: '2021-01-01',
            },
            {
                id: 1,
                media_type: 'person',
                name: 'Anna Vell',
                profile_path: '/a.jpg',
            },
            { id: 2, media_type: 'movie', title: 'Quiet Harbour' },
            { id: 5, media_type: 'collection', name: 'Harbour Collection' },
            { id: 3, media_type: 'tv', name: 'Polar Station' },
        ]);
        expect(nodes.map((item) => item.key)).toEqual([
            'movie:2',
            'person:1',
            'tv:3',
        ]);
        expect(nodes[0].year).toBe(2021);
        expect(nodes[1].imageUrl).toContain('/a.jpg');
        expect(
            mapExploreSearchResults(
                [
                    { id: 9, media_type: 'tv', name: 'A' },
                    { id: 8, media_type: 'tv', name: 'B' },
                ],
                1
            )
        ).toHaveLength(1);
    });
});

describe('ExploreGraphService', () => {
    const catalogRow: CatalogTitleMatch = {
        queryTitle: 'Quiet Harbour',
        playlistId: 'x1',
        playlistName: 'Lighthouse TV',
        categoryId: 3,
        xtreamId: 44,
        type: 'movie',
        trailingYear: null,
    };

    function setup(options: { matcher: boolean; tmdb?: boolean }) {
        const searchMulti = vi
            .fn()
            .mockResolvedValue([
                { id: 1, media_type: 'person', name: 'Anna Vell' },
            ]);
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: TmdbEnrichmentService,
                    useValue: { isEnabled: () => options.tmdb !== false },
                },
                {
                    provide: CatalogTitleMatchService,
                    useValue: {
                        isAvailable: options.matcher,
                        matchTitles: vi.fn().mockResolvedValue([catalogRow]),
                        visibleMatches: (rows: CatalogTitleMatch[]) => rows,
                    },
                },
                { provide: TmdbApiService, useValue: { searchMulti } },
                {
                    provide: TmdbRuntimeService,
                    useValue: { language: () => 'en-US', apiKey: () => 'k' },
                },
            ],
        });
        return { service: TestBed.inject(ExploreGraphService), searchMulti };
    }

    afterEach(() => TestBed.resetTestingModule());

    const nodes = [
        node('movie:2', 'Quiet Harbour', 2021),
        node('movie:1', 'Northern Route', 2019),
        node('person:9', 'Anna Vell'),
    ];
    const any = () => ({ group: 0, order: 0 });
    const history = [known('a', 'Northern Route'), known('b', 'Quiet Harbour')];

    it('prefers the Xtream catalog and adds titles known from other sources', async () => {
        const { service } = setup({ matcher: true });
        const rows = await service.catalogRows(nodes);
        const availability = service.availability(nodes, rows, history, any);
        expect(availability.get('movie:2')).toMatchObject({
            sourceType: 'xtream',
            playlistName: 'Lighthouse TV',
            catalog: catalogRow,
        });
        expect(availability.get('movie:1')).toMatchObject({
            sourceType: 'stalker',
            knownUid: 'a',
            catalog: null,
        });
        expect(availability.has('person:9')).toBe(false);
    });

    it('still matches known titles where the catalog matcher is missing', async () => {
        const { service } = setup({ matcher: false });
        const rows = await service.catalogRows(nodes);
        const availability = service.availability(nodes, rows, history, any);
        expect([...availability.keys()].sort()).toEqual(['movie:1', 'movie:2']);
        expect(availability.get('movie:2')?.knownUid).toBe('b');
    });

    it('opens a title in a source that answers', () => {
        const { service } = setup({ matcher: true });
        const elsewhere: CatalogTitleMatch = {
            ...catalogRow,
            playlistId: 'x2',
            playlistName: 'Coast TV',
        };
        const groups: Record<string, number | undefined> = {
            x1: 2,
            x2: 1,
            p1: 1,
        };
        const rankOf = ({ playlistId }: { playlistId: string }) => {
            const group = groups[playlistId];
            // The catalog's source is not checked yet, the others answer.
            const order = playlistId === 'x1' ? 1 : 0;
            return group === undefined ? null : { group, order };
        };
        const open = (rows: CatalogTitleMatch[]) =>
            service.availability(nodes, rows, history, rankOf).get('movie:2');

        expect(open([catalogRow, elsewhere])?.playlistId).toBe('x2');
        // The only catalog row does not answer, the watched copy does.
        expect(open([catalogRow])?.knownUid).toBe('b');
        groups['x1'] = 1;
        expect(open([catalogRow])?.knownUid).toBe('b');
        // Both alike: the catalog row stays first.
        expect(open([elsewhere])?.playlistId).toBe('x2');
        // Sources that must not be opened leave the title out.
        groups['x1'] = groups['p1'] = undefined;
        expect(open([catalogRow])).toBeUndefined();
    });

    it('searches TMDB only for a real query while TMDB is on', async () => {
        const { service, searchMulti } = setup({ matcher: false });
        expect(await service.search(' a ')).toEqual([]);
        expect(searchMulti).not.toHaveBeenCalled();
        expect((await service.search('anna')).map((item) => item.key)).toEqual([
            'person:1',
        ]);
        expect(searchMulti).toHaveBeenCalledWith('anna', 'en-US', 'k');

        TestBed.resetTestingModule();
        const off = setup({ matcher: false, tmdb: false });
        expect(await off.service.search('anna')).toEqual([]);
        expect(off.searchMulti).not.toHaveBeenCalled();
    });
});
