import { checkboxRange } from './checkbox-range';

describe('checkboxRange', () => {
    const listed = ['a', 'b', 'c', 'd'];

    it('covers everything between two clicks, in either direction', () => {
        expect(checkboxRange(listed, 'b', 'd', true)).toEqual(['b', 'c', 'd']);
        expect(checkboxRange(listed, 'c', 'a', true)).toEqual(['a', 'b', 'c']);
    });

    it('covers one row without Shift, a first click or a listed anchor', () => {
        expect(checkboxRange(listed, 'a', 'c', false)).toEqual(['c']);
        expect(checkboxRange(listed, null, 'c', true)).toEqual(['c']);
        expect(checkboxRange(listed, 'filtered out', 'c', true)).toEqual(['c']);
    });
});
