import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { CatalogGenreKey } from '@iptvnator/portal/shared/util';
import type { ContentType } from '../../xtream-state';
import { XtreamMovieGenresService } from '../xtream-movie-genres.service';
import type { CatalogVersions } from './with-catalog-versions.feature';
import { createCatalogGenreState } from './with-catalog-genre-filter.feature';
import type { XtreamSelectionItem } from './with-selection.models';

const card = (xtream_id: number, genre: string | null = null) =>
    ({ xtream_id, genre }) as unknown as XtreamSelectionItem;

describe('genres of movies that TMDB named', () => {
    const genreFilter = signal<CatalogGenreKey | null>(null);
    const contentType = signal<ContentType>('vod');
    const lookedUp = signal<((id: number) => string | null) | null>(null);
    const versions = signal<CatalogVersions>(
        new Map([[4, [card(4), card(40)]]]) as CatalogVersions
    );
    const cards = signal([card(1, 'Comedy'), card(2), card(3), card(4)]);

    function state() {
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: XtreamMovieGenresService,
                    useValue: { genreTextOf: lookedUp },
                },
            ],
        });
        return TestBed.runInInjectionContext(() =>
            createCatalogGenreState(
                { cards, versions },
                genreFilter,
                contentType
            )
        );
    }

    beforeEach(() => {
        const texts: Record<number, string> = {
            1: 'war',
            2: 'drama',
            40: 'drama, war',
        };
        lookedUp.set((id) => texts[id] ?? null);
        genreFilter.set(null);
        contentType.set('vod');
    });

    it('keeps the genre of the provider and fills in the rest', () => {
        const genres = state();
        expect(genres.facets()).toEqual([
            { key: 'drama', count: 2 },
            { key: 'comedy', count: 1 },
            { key: 'war', count: 1 },
        ]);

        genreFilter.set('drama');
        expect(genres.filtered().map((item) => item.xtream_id)).toEqual([2, 4]);
    });

    it('reads nothing of it for series, or before anything is known', () => {
        const genres = state();
        const provided = [{ key: 'comedy', count: 1 }];
        contentType.set('series');
        expect(genres.facets()).toEqual(provided);
        contentType.set('vod');
        lookedUp.set(null);
        expect(genres.facets()).toEqual(provided);
    });
});
