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
    let state: ReturnType<typeof createExploreAvailability>;

    beforeEach(() => {
        ranks.set({ old: 1, nova: 1 });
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
                    useValue: { supportsStatusFilter: false },
                },
                {
                    provide: SourceChoiceService,
                    useValue: {
                        sources: () => new Map<string, SourceStatus>(),
                        rankOf:
                            () =>
                            ({ playlistId }: { playlistId: string }) => ({
                                group: ranks()[playlistId],
                                order: 0,
                            }),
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
