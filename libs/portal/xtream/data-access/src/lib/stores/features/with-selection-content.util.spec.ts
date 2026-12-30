import { filterBySearchTerm } from './with-selection-content.util';
import type { XtreamSelectionItem } from './with-selection.models';

describe('catalogue search accents', () => {
    const visible = [
        { id: 1, title: '\u00c9cole de musique' },
        { id: 2, title: 'Ecole internationale' },
        { id: 3, title: 'Autre titre' },
        { id: 4, name: 'Noe\u0308l au Qu\u00e9bec' },
    ] as unknown as XtreamSelectionItem[];

    it('matches both spellings and preserves the visible catalogue order', () => {
        expect(filterBySearchTerm(visible, 'ecole')).toEqual(
            visible.slice(0, 2)
        );
        expect(filterBySearchTerm(visible, '\u00e9cole')).toEqual(
            visible.slice(0, 2)
        );
        expect(filterBySearchTerm(visible, 'E\u0301COLE')).toEqual(
            visible.slice(0, 2)
        );
    });

    it('matches composed and decomposed accents on the name fallback', () => {
        expect(filterBySearchTerm(visible, 'noel')).toEqual([visible[3]]);
        expect(filterBySearchTerm(visible, 'qu\u00e9bec')).toEqual([
            visible[3],
        ]);
    });

    it('does not change source membership, reorder or clone an empty search', () => {
        expect(filterBySearchTerm(visible.slice(1, 2), 'ecole')).toEqual([
            visible[1],
        ]);
        expect(filterBySearchTerm(visible, '')).toBe(visible);
    });
});
