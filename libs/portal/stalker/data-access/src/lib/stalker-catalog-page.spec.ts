import {
    isStalkerCatalogRefusal,
    parseStalkerCatalogPage,
    stalkerCatalogRowId,
    toStalkerCatalogItem,
} from './stalker-catalog-page';

describe('Stalker catalog page', () => {
    it('reads rows and a usable total', () => {
        expect(
            parseStalkerCatalogPage({
                js: { data: [{ id: 1 }, null, 'junk'], total_items: '40' },
            })
        ).toEqual({ rows: [{ id: 1 }], totalItems: 40 });
        expect(parseStalkerCatalogPage({ js: [{ id: 2 }] })).toEqual({
            rows: [{ id: 2 }],
            totalItems: null,
        });
    });

    it.each([null, '', undefined, 'many', -1, 1.5])(
        'treats total_items %p as unknown, never as zero',
        (total_items) => {
            expect(
                parseStalkerCatalogPage({
                    js: { data: [{ id: 1 }], total_items },
                }).totalItems
            ).toBeNull();
        }
    );

    it.each([
        ['null', { js: null }],
        ['false', { js: false as const }],
        ['an empty list', { js: [] }],
        ['no rows and a zero total', { js: { total_items: 0 } }],
        [
            'null rows and a zero total',
            { js: { data: null, total_items: '0' } },
        ],
    ])('accepts an empty catalog sent as %s', (_name, response) => {
        expect(parseStalkerCatalogPage(response).rows).toEqual([]);
    });

    it.each([
        ['a portal error', { js: { error: 'nope' } }],
        ['a top-level error', { error: 'nope', js: { data: [] } }],
        ['no envelope', {}],
        ['rows missing without a total', { js: { total_items: 12 } }],
    ])('rejects %s', (_name, response) => {
        expect(() => parseStalkerCatalogPage(response)).toThrow();
    });

    it('maps a row to what the copy stores', () => {
        const row = { id: 7, o_name: 'Original', category_id: 3, added: 0 };
        expect(toStalkerCatalogItem(row)).toEqual({
            providerId: '7',
            title: 'Original',
            categoryId: '3',
            added: '0',
            payload: row,
        });
        expect(toStalkerCatalogItem({ id: ' 8 ', name: {} })).toMatchObject({
            providerId: '8',
            title: '',
            categoryId: null,
            added: null,
        });
        expect(stalkerCatalogRowId({})).toBeNull();
        expect(stalkerCatalogRowId({ id: 5 })).toBe('5');
    });

    it('stops on authorization failures and rate limits only', () => {
        expect(
            isStalkerCatalogRefusal(new Error('HTTP Error 429: Too Many'))
        ).toBe(true);
        expect(isStalkerCatalogRefusal(new Error('HTTP Error 401: no'))).toBe(
            true
        );
        expect(isStalkerCatalogRefusal(new Error('socket hang up'))).toBe(
            false
        );
        expect(isStalkerCatalogRefusal(null)).toBe(false);
    });
});
