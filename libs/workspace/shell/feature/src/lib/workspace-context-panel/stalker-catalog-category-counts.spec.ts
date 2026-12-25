import {
    ALL_CATEGORIES_WITHHELD,
    type StalkerCatalogTypeState,
} from '@iptvnator/shared/interfaces';
import {
    stalkerCatalogCategoryCounts,
    stalkerNewTitlesCount,
    withNewTitlesRow,
} from './stalker-catalog-category-counts';

const state = (
    categoryCounts?: Record<string, number>
): StalkerCatalogTypeState => ({
    type: 'vod',
    status: 'complete',
    run: 1,
    nextPage: 1,
    total: 5,
    loaded: 5,
    stored: 5,
    completedAt: '2026-12-24T20:00:00.000Z',
    categoryCounts,
});

const categories = [
    { category_id: '*' },
    { category_id: '7' },
    { category_id: '9' },
];

describe('stalkerCatalogCategoryCounts', () => {
    it('counts the shown categories and totals them under the All row', () => {
        const counts = stalkerCatalogCategoryCounts(
            [state({ '7': 3, '9': 1, '12': 40 })],
            'vod',
            categories,
            [...categories, { category_id: '12' }]
        );
        // Category 12 is listed but not on screen (hidden or locked): not in
        // the total.
        expect([...(counts ?? [])]).toEqual([
            [7, 3],
            [9, 1],
            [Number.NaN, 4],
        ]);
    });

    it('leaves a category the copy does not know without a count', () => {
        const counts = stalkerCatalogCategoryCounts(
            [state({ '7': 3 })],
            'vod',
            categories
        );
        expect(counts?.has(9)).toBe(false);
    });

    it('omits the All count when it cannot be established', () => {
        // Titles without a category would be missing from the total.
        expect(
            stalkerCatalogCategoryCounts(
                [state({ '7': 3, '': 2 })],
                'vod',
                categories
            )?.has(Number.NaN)
        ).toBe(false);
        // A category the portal does not list: the total would be partial.
        expect(
            stalkerCatalogCategoryCounts(
                [state({ '55': 3 })],
                'vod',
                categories
            )?.has(Number.NaN)
        ).toBe(false);
    });

    it('has no counts without a finished copy of that type', () => {
        expect(
            stalkerCatalogCategoryCounts([state()], 'vod', categories)
        ).toBeNull();
        expect(
            stalkerCatalogCategoryCounts(
                [state({ '7': 3 })],
                'series',
                categories
            )
        ).toBeNull();
        expect(
            stalkerCatalogCategoryCounts(null, 'vod', categories)
        ).toBeNull();
    });
});

describe('the "New" row', () => {
    const withNew = (newCounts?: Record<string, number>) => [
        { ...state(), newCounts },
    ];

    it('counts the new titles outside hidden or locked categories', () => {
        expect(
            stalkerNewTitlesCount(
                withNew({ '7': 2, '12': 5, '': 1 }),
                'vod',
                new Set(['12'])
            )
        ).toBe(3);
        expect(stalkerNewTitlesCount(withNew(), 'vod', new Set())).toBe(0);
        expect(
            stalkerNewTitlesCount(withNew({ '7': 2 }), 'series', new Set())
        ).toBe(0);
        expect(stalkerNewTitlesCount(null, 'vod', new Set())).toBe(0);
        expect(
            stalkerNewTitlesCount(
                withNew({ '7': 2 }),
                'vod',
                ALL_CATEGORIES_WITHHELD
            )
        ).toBe(0);
    });

    it('leads the rail while there are new titles and no category search', () => {
        const [row, ...rest] = withNewTitlesRow(categories, 4, '');
        expect(row).toEqual(
            expect.objectContaining({
                category_id: '@new',
                labelKey: 'WORKSPACE.CONTEXT.NEW_TITLES',
                appRow: true,
                ownCount: 4,
                accent: 'new',
            })
        );
        expect(rest).toEqual(categories);
        expect(withNewTitlesRow(categories, 0, '')).toEqual(categories);
        expect(withNewTitlesRow(categories, 4, 'dra')).toEqual(categories);
    });
});
