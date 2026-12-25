import { signal } from '@angular/core';
import { ComponentFixture } from '@angular/core/testing';
import type {
    CatalogGenreFacet,
    CatalogGenreKey,
} from '@iptvnator/portal/shared/util';
import { CategoryContentViewComponent } from '../category-content-view.component';

/** Companion cases share the existing catalog fixture without enlarging its suite. */
export function registerGenreBarCases({
    getFixture,
    catalog,
}: {
    getFixture(): ComponentFixture<CategoryContentViewComponent>;
    /** The facade double; the genre members are added for these cases only. */
    catalog: object;
}) {
    describe('genre bar', () => {
        const facets = signal<readonly CatalogGenreFacet[]>([]);
        const genre = signal<CatalogGenreKey | null>(null);
        const setGenreFilter = vi.fn((value: CatalogGenreKey | null) =>
            genre.set(value)
        );
        const chips = () =>
            Array.from(
                getFixture().nativeElement.querySelectorAll('.genre-chip')
            ) as HTMLButtonElement[];

        beforeEach(() => {
            facets.set([
                { key: 'drama', count: 2 },
                { key: 'comedy', count: 1 },
            ]);
            genre.set(null);
            setGenreFilter.mockClear();
            Object.assign(catalog, {
                genreFacets: facets,
                genreFilter: genre,
                setGenreFilter,
            });
        });

        afterEach(() => {
            Object.assign(catalog, {
                genreFacets: undefined,
                genreFilter: undefined,
                setGenreFilter: undefined,
            });
        });

        it('passes the chosen genre to the catalog and marks its chip', () => {
            getFixture().detectChanges();
            expect(chips()).toHaveLength(3);

            chips()[1].click();
            getFixture().detectChanges();

            expect(setGenreFilter).toHaveBeenCalledWith('drama');
            expect(chips()[1].getAttribute('aria-pressed')).toBe('true');
        });

        it('hides a bar with one genre unless that genre is chosen', () => {
            facets.set([{ key: 'drama', count: 2 }]);
            getFixture().detectChanges();
            expect(chips()).toHaveLength(0);

            genre.set('drama');
            getFixture().detectChanges();
            expect(chips()).toHaveLength(2);
        });
    });
}
