import type { XCategoryFromDb } from '@iptvnator/services';
import { projectStandaloneCategorySelection } from './import-existing-category-defaults';

const row = (
    id: number,
    rawCategoryId: string,
    name: string
): XCategoryFromDb => ({
    id,
    xtream_id: id,
    rawCategoryId,
    name,
    hidden: false,
    locked: false,
    playlist_id: 'source',
    type: 'movies',
});
const old = [
    { xtreamId: 7, rawCategoryId: null, name: 'French', hidden: true },
];

describe('standalone category visibility witness', () => {
    it('transfers the exact witnessed raw key, leaves new categories enabled', () => {
        expect(
            projectStandaloneCategorySelection(old, [
                row(7, '007', 'French'),
                row(8, '8', 'New'),
            ]).map((r) => [r.rawCategoryId, r.hidden])
        ).toEqual([
            ['007', true],
            ['8', false],
        ]);
    });
    it('refuses numeric collisions or renamed/missing legacy identities', () => {
        expect(() =>
            projectStandaloneCategorySelection(old, [
                row(7, '7', 'French'),
                row(7, '007', 'French'),
            ])
        ).toThrow('cannot be verified');
        expect(() =>
            projectStandaloneCategorySelection(old, [row(7, '007', 'Changed')])
        ).toThrow('cannot be verified');
        expect(() => projectStandaloneCategorySelection(old, [])).toThrow(
            'cannot be verified'
        );
    });
    it('allows a previously witnessed raw identity to survive a category rename but refuses changed raw IDs', () => {
        const witnessed = [{ ...old[0], rawCategoryId: '007' }];
        expect(
            projectStandaloneCategorySelection(witnessed, [
                row(7, '007', 'Changed'),
            ])[0].hidden
        ).toBe(true);
        expect(() =>
            projectStandaloneCategorySelection(witnessed, [
                row(7, '7', 'French'),
            ])
        ).toThrow('cannot be verified');
    });
});
