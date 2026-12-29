import type { XCategoryFromDb } from '@iptvnator/services';
import { previewStandaloneCategorySelection } from './import-existing-category-defaults';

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
    it('uses the exact witnessed raw key and leaves new categories hidden', () => {
        expect(
            previewStandaloneCategorySelection(old, [
                row(7, '007', 'French'),
                row(8, '8', 'New'),
            ]).rows.map((r) => [r.rawCategoryId, r.hidden])
        ).toEqual([
            ['007', true],
            ['8', true],
        ]);
    });
    it('refuses numeric collisions or renamed/missing legacy identities', () => {
        expect(() =>
            previewStandaloneCategorySelection(old, [
                row(7, '7', 'French'),
                row(7, '007', 'French'),
            ])
        ).toThrow('ambiguous');
        expect(() =>
            previewStandaloneCategorySelection(old, [row(7, '007', 'Changed')])
        ).toThrow('No verified');
        expect(() => previewStandaloneCategorySelection(old, [])).toThrow(
            'No verified'
        );
    });
    it('allows a previously witnessed raw identity to survive a category rename but refuses changed raw IDs', () => {
        const witnessed = [{ ...old[0], rawCategoryId: '007' }];
        expect(
            previewStandaloneCategorySelection(witnessed, [
                row(7, '007', 'Changed'),
            ]).rows[0].hidden
        ).toBe(true);
        expect(() =>
            previewStandaloneCategorySelection(witnessed, [
                row(7, '7', 'French'),
            ])
        ).toThrow('No verified');
    });
});

describe('verified-only review after provider inventory drift', () => {
    it('retains exact old selections and excludes renamed, removed and new identities from a proposed import', () => {
        const result = previewStandaloneCategorySelection(
            [
                {
                    xtreamId: 7,
                    rawCategoryId: null,
                    name: 'French',
                    hidden: false,
                },
                {
                    xtreamId: 8,
                    rawCategoryId: null,
                    name: 'Old name',
                    hidden: false,
                },
                {
                    xtreamId: 9,
                    rawCategoryId: null,
                    name: 'Gone',
                    hidden: true,
                },
            ],
            [
                row(7, '007', 'French'),
                row(8, '8', 'Changed'),
                row(10, '10', 'New'),
            ]
        );
        expect(result.review).toEqual({
            verified: 1,
            enabled: 1,
            unavailable: 2,
            unverifiedCurrent: 2,
        });
        expect(result.rows.map((r) => [r.rawCategoryId, r.hidden])).toEqual([
            ['007', false],
            ['8', true],
            ['10', true],
        ]);
    });
    it('refuses ambiguous or wholly unverified inventory', () => {
        expect(() =>
            previewStandaloneCategorySelection(old, [
                row(7, '007', 'French'),
                row(7, '7', 'French'),
            ])
        ).toThrow('ambiguous');
        expect(() =>
            previewStandaloneCategorySelection(old, [row(7, '007', 'Changed')])
        ).toThrow('No verified');
    });
});
