import { signal } from '@angular/core';
import type { CatalogGenreKey } from '@iptvnator/portal/shared/util';
import { createCatalogGenreState } from './with-catalog-genre-filter.feature';
import type { XtreamSelectionItem } from './with-selection.models';
import type { ContentType } from '../../xtream-state';

const item = (over: Partial<XtreamSelectionItem>) => over as XtreamSelectionItem;

const names = (entries: [number, string][]) =>
    signal<ReadonlyMap<number, string>>(new Map(entries));

describe('createCatalogGenreState', () => {
    it('builds movie genre facets from the category name when cards name none', () => {
        const refined = signal<XtreamSelectionItem[]>([
            item({ stream_id: 1, category_id: 10 }),
            item({ stream_id: 2, category_id: 10 }),
            item({ stream_id: 3, category_id: 11 }),
        ]);
        const state = createCatalogGenreState(
            refined,
            signal<CatalogGenreKey | null>(null),
            signal<ContentType>('vod'),
            names([
                [10, 'VOD | Action'],
                [11, 'Movies | Drama'],
            ])
        );
        const facets = state.facets();
        expect(facets.find((f) => f.key === 'action')?.count).toBe(2);
        expect(facets.find((f) => f.key === 'drama')?.count).toBe(1);
    });

    it('prefers the card own genre over the category fallback', () => {
        const state = createCatalogGenreState(
            signal<XtreamSelectionItem[]>([
                item({ stream_id: 1, category_id: 10, genre: 'Comedy' }),
            ]),
            signal<CatalogGenreKey | null>(null),
            signal<ContentType>('vod'),
            names([[10, 'VOD | Action']])
        );
        expect(state.facets().find((f) => f.key === 'comedy')?.count).toBe(1);
        expect(state.facets().some((f) => f.key === 'action')).toBe(false);
    });

    it('filters to the active genre and returns the original items', () => {
        const a = item({ stream_id: 1, category_id: 10 });
        const b = item({ stream_id: 2, category_id: 11 });
        const state = createCatalogGenreState(
            signal<XtreamSelectionItem[]>([a, b]),
            signal<CatalogGenreKey | null>('action'),
            signal<ContentType>('vod'),
            names([
                [10, 'VOD | Action'],
                [11, 'Movies | Drama'],
            ])
        );
        expect(state.filtered()).toEqual([a]);
    });

    it('shows no genre bar for live', () => {
        const state = createCatalogGenreState(
            signal<XtreamSelectionItem[]>([item({ stream_id: 1, category_id: 10 })]),
            signal<CatalogGenreKey | null>(null),
            signal<ContentType>('live'),
            names([[10, 'TV | Action']])
        );
        expect(state.facets()).toEqual([]);
    });

    it('ignores a category name that maps to no known genre', () => {
        const state = createCatalogGenreState(
            signal<XtreamSelectionItem[]>([item({ stream_id: 1, category_id: 10 })]),
            signal<CatalogGenreKey | null>(null),
            signal<ContentType>('vod'),
            names([[10, 'Movies 2024']])
        );
        expect(state.facets()).toEqual([]);
    });
});
