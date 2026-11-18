import { completeStalkerBulkRows, stalkerFavoritePageComplete } from './client';

describe('Stalker favorite catalog coverage', () => {
    const row = { id: '42' };

    it('accepts a full first response even when the advertised page size is smaller', () => {
        const page = {
            data: [row, { id: '43' }, { id: '44' }],
            total: 3,
            totalKnown: true,
            pageSize: 2,
        };
        expect(stalkerFavoritePageComplete(page, 0, undefined)).toBe(true);
        expect(stalkerFavoritePageComplete(page, 0, 4)).toBeUndefined();
        expect(
            stalkerFavoritePageComplete({ ...page, total: 4 }, 0, undefined)
        ).toBeUndefined();
        expect(
            stalkerFavoritePageComplete(
                { ...page, malformed: true },
                0,
                undefined
            )
        ).toBeUndefined();
    });

    it('requires an empty follow-up before accepting an unreported total', () => {
        const page = { data: [row], total: 1, totalKnown: false, pageSize: 1 };
        expect(stalkerFavoritePageComplete(page, 0, undefined)).toBe(false);
        expect(
            stalkerFavoritePageComplete({ ...page, data: [] }, 1, undefined)
        ).toBe(true);
        expect(
            stalkerFavoritePageComplete({ ...page, pageSize: 2 }, 0, undefined)
        ).toBe(false);
    });

    it('keeps the last verified total when a later page omits it', () => {
        const page = { data: [row], total: 0, totalKnown: false, pageSize: 1 };
        expect(stalkerFavoritePageComplete(page, 1, 2)).toBe(true);
        expect(
            stalkerFavoritePageComplete({ ...page, data: [] }, 1, 2)
        ).toBeUndefined();
    });

    it('accepts complete bulk arrays and rejects malformed rows', () => {
        expect(completeStalkerBulkRows({ js: [row] })).toEqual([row]);
        expect(completeStalkerBulkRows({ js: { data: [row] } })).toEqual([row]);
        expect(completeStalkerBulkRows({ js: { data: [row, null] } })).toEqual(
            []
        );
        expect(
            completeStalkerBulkRows({ js: { data: [row, {}], total_items: 2 } })
        ).toEqual([]);
    });

    it.each(['', '  '])(
        'accepts bulk rows when the count is blank (%j)',
        (total_items) => {
            expect(
                completeStalkerBulkRows({ js: { data: [row], total_items } })
            ).toEqual([row]);
        }
    );
});
