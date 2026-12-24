import type { Mock } from 'vitest';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router } from '@angular/router';
import { BehaviorSubject } from 'rxjs';
import { WorkspaceBackNavigationService } from '@iptvnator/portal/shared/data-access/workspace-back';
import { CatalogTitleMatchService } from '@iptvnator/services';
import {
    type DiscoverTitle,
    TmdbEnrichmentService,
} from '@iptvnator/shared/tmdb-runtime';
import { createDiscoverRouteState } from './discover-route.state';

function title(tmdbId: number, name: string): DiscoverTitle {
    return {
        tmdbId,
        mediaType: 'movie',
        title: name,
        originalTitle: null,
        year: 2001,
        posterUrl: null,
    };
}

describe('createDiscoverRouteState', () => {
    const queryParams = new BehaviorSubject<Record<string, string>>({
        type: 'movie',
        year: '2001',
    });
    const back = vi.fn();
    const pending: ((value: DiscoverTitle[] | null) => void)[] = [];
    let discoverTitles: Mock;

    function create(catalogReady = signal(true)) {
        const state = TestBed.runInInjectionContext(() =>
            createDiscoverRouteState({
                portal: 'xtreams',
                playlistId: () => 'pl-1',
                catalogReady,
            })
        );
        TestBed.tick();
        return state;
    }

    async function settle(): Promise<void> {
        await Promise.resolve();
        await Promise.resolve();
        TestBed.tick();
    }

    beforeEach(() => {
        queryParams.next({ type: 'movie', year: '2001' });
        back.mockReset();
        pending.length = 0;
        discoverTitles = vi.fn(
            () =>
                new Promise<DiscoverTitle[] | null>((resolve) =>
                    pending.push(resolve)
                )
        );
        TestBed.configureTestingModule({
            providers: [
                { provide: Router, useValue: { navigate: vi.fn() } },
                {
                    provide: ActivatedRoute,
                    useValue: {
                        queryParams,
                        snapshot: {
                            queryParams: queryParams.value,
                            pathFromRoot: [],
                        },
                    },
                },
                { provide: WorkspaceBackNavigationService, useValue: { back } },
                {
                    provide: TmdbEnrichmentService,
                    useValue: { discoverTitles },
                },
                {
                    provide: CatalogTitleMatchService,
                    useValue: {
                        isAvailable: false,
                        matchTitles: vi.fn(),
                        visibleMatches: (matches: unknown[]) => matches,
                    },
                },
            ],
        });
    });

    it('lists the titles TMDB returns for the facet in the query params', async () => {
        const state = create();
        expect(discoverTitles).toHaveBeenCalledWith('movie', {
            year: 2001,
            genreId: null,
            countryCode: null,
        });
        expect(state.isLoading()).toBe(true);

        pending[0]([title(1, 'Heat')]);
        await settle();

        expect(state.isLoading()).toBe(false);
        expect(state.items().map((item) => item.title)).toEqual(['Heat']);
    });

    it('treats a failed request as an empty list', async () => {
        const state = create();
        pending[0](null);
        await settle();

        expect(state.isLoading()).toBe(false);
        expect(state.items()).toEqual([]);
    });

    it('drops a slow answer for the previous facet', async () => {
        const state = create();
        queryParams.next({ type: 'movie', year: '2002' });
        TestBed.tick();

        pending[0]([title(1, 'Old')]);
        await settle();
        expect(state.items()).toEqual([]);
        expect(state.isLoading()).toBe(true);

        pending[1]([title(2, 'New')]);
        await settle();
        expect(state.items().map((item) => item.title)).toEqual(['New']);
    });

    it('asks TMDB nothing without a facet', () => {
        queryParams.next({ type: 'tv' });
        const state = create();

        expect(discoverTitles).not.toHaveBeenCalled();
        expect(state.isLoading()).toBe(false);
        expect(state.items()).toEqual([]);
    });

    it('keeps loading until the portal catalog is ready', async () => {
        const catalogReady = signal(false);
        const state = create(catalogReady);
        pending[0]([title(1, 'Heat')]);
        await settle();
        expect(state.isLoading()).toBe(true);

        catalogReady.set(true);
        expect(state.isLoading()).toBe(false);
    });

    it('goes back to the catalog section of the facet', () => {
        const state = create();
        state.goBack();
        expect(back).toHaveBeenCalledWith(expect.any(Function));
    });
});
