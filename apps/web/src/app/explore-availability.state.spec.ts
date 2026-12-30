import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
    SourceChoiceService,
    SourceStatusService,
} from '@iptvnator/portal/shared/data-access';
import { CatalogTitleMatchService } from '@iptvnator/services/catalog-title-match';
import type {
    CatalogTitleMatch,
    SourceStatus,
} from '@iptvnator/shared/interfaces';
import {
    type ExploreGraph,
    ExploreGraphService,
    type ExploreNode,
    TmdbApiService,
    TmdbEnrichmentService,
    TmdbRuntimeService,
} from '@iptvnator/shared/tmdb-runtime';
import { createExploreAvailability } from './explore-availability.state';

// Synthetic sources and titles only.
const node = (tmdbId: number, title: string): ExploreNode => ({
    key: `movie:${tmdbId}`,
    kind: 'movie',
    tmdbId,
    title,
    year: null,
    imageUrl: null,
});
const row = (queryTitle: string, playlistId: string): CatalogTitleMatch => ({
    queryTitle,
    playlistId,
    playlistName: playlistId,
    categoryId: 3,
    xtreamId: 44,
    type: 'movie',
    trailingYear: null,
});

describe('createExploreAvailability', () => {
    const ranks = signal<Record<string, number>>({});
    const matchTitles = jest.fn();
    const ensureChecked = jest.fn();
    const sources = new Map(
        ['old', 'nova', 'watched'].map((_id) => [
            _id,
            {
                playlist: { _id, url: `https://${_id}.example.test/list` },
                status: { reachability: 'unknown' } as SourceStatus,
            },
        ])
    );
    let state: ReturnType<typeof createExploreAvailability>;

    beforeEach(() => {
        ranks.set({ old: 1, nova: 1 });
        ensureChecked.mockClear();
        matchTitles
            .mockReset()
            .mockImplementation(async ([title]: string[]) => [
                row(title, 'old'),
                row(title, 'nova'),
            ]);
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: CatalogTitleMatchService,
                    useValue: {
                        isAvailable: true,
                        matchTitles,
                        visibleMatches: (rows: unknown[]) => rows,
                    },
                },
                { provide: TmdbEnrichmentService, useValue: {} },
                { provide: TmdbApiService, useValue: {} },
                { provide: TmdbRuntimeService, useValue: {} },
                {
                    provide: SourceStatusService,
                    useValue: {
                        supportsStatusFilter: true,
                        tracks: () => true,
                        ensureChecked,
                    },
                },
                {
                    provide: SourceChoiceService,
                    useValue: {
                        sources: () => sources,
                        rankOf:
                            () =>
                            ({ playlistId }: { playlistId: string }) =>
                                playlistId in ranks()
                                    ? { group: ranks()[playlistId], order: 0 }
                                    : null,
                    },
                },
            ],
        });
        TestBed.inject(ExploreGraphService);
        state = TestBed.runInInjectionContext(createExploreAvailability);
    });

    const source = (key: string) => state.availability().get(key)?.playlistId;

    it('moves a title when its source stops answering', async () => {
        await state.match([node(1, 'Quiet Harbour')], [], () => true);
        expect(source('movie:1')).toBe('old');
        ranks.set({ old: 2, nova: 1 });
        expect(source('movie:1')).toBe('nova');
    });

    it('keeps "Only titles I have" true when a source changes', async () => {
        const nodes = [node(1, 'Quiet Harbour'), node(2, 'Northern Route')];
        const graph = {
            centre: node(9, 'Glass Tide'),
            links: nodes.map((item) => ({ relation: 'similar', node: item })),
        } as unknown as ExploreGraph;
        const links = () => state.graph()?.links.map((link) => link.node.key);
        // The second title is only in a source whose account has expired.
        matchTitles.mockResolvedValue([
            row('Quiet Harbour', 'old'),
            row('Northern Route', 'gone'),
        ]);

        state.show(graph, 12);
        expect(links()).toEqual(['movie:1', 'movie:2']);
        await state.match(nodes, [], () => true);
        expect(links()).toEqual(['movie:1']);

        const before = state.graph();
        ranks.set({ old: 2 });
        expect(state.graph()).toBe(before);
        ranks.set({ old: 2, gone: 1 });
        expect(links()).toEqual(['movie:1', 'movie:2']);

        state.show(graph);
        ranks.set({});
        expect(links()).toEqual(['movie:1', 'movie:2']);
    });

    it('checks only the sources the titles open in', async () => {
        const checked = () => ensureChecked.mock.calls.map(([p]) => p._id);
        ranks.set({ old: 2, nova: 1, watched: 1 });
        matchTitles.mockResolvedValue([
            row('Quiet Harbour', 'old'),
            row('Quiet Harbour', 'nova'),
        ]);
        TestBed.tick();
        expect(checked()).toEqual([]);

        // The second title is known from history only.
        await state.match(
            [node(1, 'Quiet Harbour'), node(2, 'Northern Route')],
            [
                {
                    uid: 'k',
                    sourceType: 'stalker',
                    type: 'movie',
                    title: 'Northern Route',
                    playlistId: 'watched',
                    playlistName: 'Watched',
                    imageUrl: null,
                    year: null,
                },
            ],
            () => true
        );
        TestBed.tick();
        TestBed.tick();
        expect(source('movie:2')).toBe('watched');
        expect(checked()).toEqual(['nova', 'watched']);
    });

    it('adds the second pass, drops a stale one and starts over', async () => {
        await state.match([node(1, 'Quiet Harbour')], [], () => true);
        await state.match([node(2, 'Northern Route')], [], () => true);
        expect(
            await state.match([node(3, 'Glass Tide')], [], () => false)
        ).toBe(false);
        expect([...state.availability().keys()]).toEqual([
            'movie:1',
            'movie:2',
        ]);
        state.reset();
        expect(state.availability().size).toBe(0);
    });
});
