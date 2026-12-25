import {
    isAllCategoryRow,
    withAllCategoryCount,
    withAllCategoryRow,
} from './workspace-all-category-row';

describe('workspace all-category row', () => {
    const categories = [
        { id: 1, category_name: 'Drama' },
        { id: 2, category_name: 'Comedy' },
    ];

    it('puts the row first and adds none to an empty list', () => {
        const rows = withAllCategoryRow(categories);

        expect(rows).toHaveLength(3);
        expect(isAllCategoryRow(rows[0])).toBe(true);
        expect(rows[0].labelKey).toBe('PORTALS.ALL_CATEGORIES');
        expect(rows.slice(1).some(isAllCategoryRow)).toBe(false);
        expect(withAllCategoryRow([])).toEqual([]);
    });

    it('counts only the listed categories for the row', () => {
        const counts = new Map([
            [1, 3],
            [2, 4],
            [9, 50],
        ]);

        const withTotal = withAllCategoryCount(categories, counts);

        expect(withTotal.get(Number('*'))).toBe(7);
        expect(withTotal.get(1)).toBe(3);
        expect(counts.has(Number('*'))).toBe(false);
    });
});
