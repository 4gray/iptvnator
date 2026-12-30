import { filterBySearchTerm } from './with-selection-content.util';
import type { XtreamSelectionItem } from './with-selection.models';

describe('catalogue search accents', () => {
    const visible = [
        { id: 1, title: 'École Test 01' },
        { id: 2, title: 'Ecole Test 02' },
        { id: 3, title: 'Test 03' },
        { id: 4, name: 'Test 04 Noe\u0308l Québec' },
    ] as unknown as XtreamSelectionItem[];

    it('matches both spellings and preserves the visible catalogue order', () => {
        expect(filterBySearchTerm(visible, 'ecole')).toEqual(
            visible.slice(0, 2)
        );
        expect(filterBySearchTerm(visible, 'école')).toEqual(
            visible.slice(0, 2)
        );
        expect(filterBySearchTerm(visible, 'E\u0301COLE')).toEqual(
            visible.slice(0, 2)
        );
    });

    it('matches composed and decomposed accents on the name fallback', () => {
        expect(filterBySearchTerm(visible, 'noel')).toEqual([visible[3]]);
        expect(filterBySearchTerm(visible, 'québec')).toEqual([visible[3]]);
    });

    it('does not change source membership, reorder or clone an empty search', () => {
        expect(filterBySearchTerm(visible.slice(1, 2), 'ecole')).toEqual([
            visible[1],
        ]);
        expect(filterBySearchTerm(visible, '')).toBe(visible);
    });
});
