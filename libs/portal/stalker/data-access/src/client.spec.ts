import { stalkerFavoriteReference } from '@iptvnator/shared/interfaces/favorites-sync';
import {
    completeStalkerBulkRows,
    stalkerBulkRows,
    stalkerFavoritePageComplete,
    StalkerPagedCatalog,
} from './client';

describe('Stalker favorite catalog coverage', () => {
    const row = { id: '42' };

    it.each([{ js: { data: null } }, {}])(
        'handles malformed favorite replies as coverage gaps without caching them for browsing (%j)',
        async (reply) => {
            const send = jest.fn(async () => reply);
            const catalog = new StalkerPagedCatalog(send);
            const signal = new AbortController().signal;
            const params = { type: 'vod' };
            await expect(
                catalog.loadFavoritePage(params, 0, signal)
            ).resolves.toMatchObject({
                data: [],
                malformed: true,
                pageSize: 1,
            });
            await expect(catalog.load(params, 0, signal)).rejects.toThrow(
                'Invalid Stalker catalog response'
            );
            expect(send).toHaveBeenCalledTimes(2);
        }
    );

    it('does not count duplicate identities with different names within a reply', () => {
        const data = [row, { id: 42, name: 'Synthetic renamed channel' }];
        expect(
            stalkerFavoritePageComplete(
                { data, total: 2, totalKnown: true, pageSize: 2 },
                0,
                undefined,
                new Set()
            )
        ).toBeUndefined();
        expect(
            stalkerFavoritePageComplete(
                { data, total: 2, totalKnown: true, pageSize: 2 },
                0,
                undefined
            )
        ).toBeUndefined();
        expect(
            completeStalkerBulkRows({ js: { total_items: 2, data } })
        ).toEqual([]);
        expect(stalkerBulkRows({ js: { total_items: 2, data } })).toEqual(data);
    });

    it('uses a resolved ITV reference for counted bulk coverage', () => {
        const data = [{ ...row, stream_type: 'live' }, row];
        expect(
            completeStalkerBulkRows({ js: { data, total_items: 2 } }, (item) =>
                stalkerFavoriteReference({
                    ...item,
                    favoriteContentType: 'itv',
                })
            )
        ).toEqual([]);
    });

    it('does not count a repeated wire page toward catalog coverage', () => {
        const page = { data: [row], total: 2, totalKnown: true, pageSize: 1 };
        const seen = new Set<string>();
        expect(stalkerFavoritePageComplete(page, 0, undefined, seen)).toBe(
            false
        );
        expect(
            stalkerFavoritePageComplete(
                {
                    ...page,
                    data: [{ ...row, name: 'Synthetic updated channel' }],
                },
                1,
                2,
                seen
            )
        ).toBeUndefined();
        const overlap = new Set<string>();
        const first = {
            ...page,
            data: [row, { id: '43' }],
            total: 4,
            pageSize: 2,
        };
        expect(stalkerFavoritePageComplete(first, 0, undefined, overlap)).toBe(
            false
        );
        expect(
            stalkerFavoritePageComplete(
                { ...first, data: [{ id: '44' }, row] },
                2,
                4,
                overlap
            )
        ).toBeUndefined();
    });

    it('counts Stalker series modes independently when the portal reuses the row ID', () => {
        const data = [
            { ...row, is_series: true, series: [1, 2] },
            { ...row, is_series: true },
        ];
        expect(
            stalkerFavoritePageComplete(
                { data, total: 2, totalKnown: true, pageSize: 2 },
                0,
                undefined
            )
        ).toBe(true);
        expect(
            completeStalkerBulkRows({ js: { data, total_items: 2 } })
        ).toEqual(data);
    });

    it('retains valid collision evidence without accepting an incomplete bulk reply', () => {
        const conflicting = { ...row, cmd: 'https://media.example/other' };
        const response = { js: { total_items: 3, data: [row, conflicting] } };
        expect(stalkerBulkRows(response)).toEqual([row, conflicting]);
        expect(completeStalkerBulkRows(response)).toEqual([]);
        expect(stalkerBulkRows({ js: [row, null, {}, conflicting] })).toEqual([
            row,
            conflicting,
        ]);
        expect(stalkerBulkRows({ js: { data: 'invalid' } })).toEqual([]);
        expect(stalkerBulkRows(undefined)).toEqual([]);
        expect(completeStalkerBulkRows(undefined)).toEqual([]);
    });

    it('keeps ordinary wire offsets when an object has no provider ID, while favorite lookup rejects it', async () => {
        const catalog = new StalkerPagedCatalog(async (params) => ({
            js: {
                total_items: 250,
                max_page_items: 100,
                data: Array.from(
                    {
                        length: Math.min(
                            100,
                            250 - (Number(params['p']) - 1) * 100
                        ),
                    },
                    (_, i) => {
                        const id = (Number(params['p']) - 1) * 100 + i + 1;
                        return id === 11
                            ? { name: 'Synthetic row without an ID' }
                            : { id };
                    }
                ),
            },
        }));
        const signal = new AbortController().signal;
        const pages = [];
        for (let page = 0; page < 5; page++)
            pages.push(await catalog.load({}, page, signal));
        const ids = pages
            .flatMap((page) => page.data.map((item) => item['id']))
            .filter((id) => id !== undefined);
        expect(ids).toEqual(
            Array.from({ length: 250 }, (_, i) => i + 1).filter(
                (id) => id !== 11
            )
        );
        expect(
            stalkerFavoritePageComplete(
                await catalog.loadFavoritePage({}, 0, signal),
                0,
                undefined
            )
        ).toBeUndefined();
    });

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

    it.each(
        ['unavailable', -1, 1.5, '1.5', true, '0x1', '1e0', [1]].map(
            (total) => [total]
        )
    )(
        'retains rows but cannot prove coverage with an invalid total (%j)',
        async (total_items) => {
            const reply = { js: { data: [row], total_items } };
            const catalog = new StalkerPagedCatalog(async () => reply);
            const page = await catalog.loadFavoritePage(
                { type: 'itv' },
                0,
                new AbortController().signal
            );
            expect(page).toMatchObject({ data: [row], totalKnown: false });
            expect(
                stalkerFavoritePageComplete(page, 0, undefined)
            ).toBeUndefined();
            expect(stalkerBulkRows(reply)).toEqual([row]);
            expect(completeStalkerBulkRows(reply)).toEqual([]);
        }
    );

    it.each([' 01 ', '1.0', '1.00'])(
        'accepts a whole decimal count advertised as a string (%j)',
        async (total_items) => {
            const reply = { js: { data: [row], total_items } };
            const catalog = new StalkerPagedCatalog(async () => reply);
            const page = await catalog.loadFavoritePage(
                { type: 'itv' },
                0,
                new AbortController().signal
            );
            expect(stalkerFavoritePageComplete(page, 0, undefined)).toBe(true);
            expect(completeStalkerBulkRows(reply)).toEqual([row]);
        }
    );

    it.each(['+4.0', '4e0'])(
        'preserves browsing totals that cannot prove favorite completeness (%j)',
        async (total_items) => {
            const rows = [1, 2, 3, 4].map((id) => ({ id }));
            const catalog = new StalkerPagedCatalog(async (params) => ({
                js: {
                    data: rows.slice(
                        (Number(params['p']) - 1) * 2,
                        Number(params['p']) * 2
                    ),
                    max_page_items: 2,
                    total_items,
                },
            }));
            const params = { type: 'vod' };
            const signal = new AbortController().signal;
            expect(await catalog.load(params, 0, signal)).toMatchObject({
                data: rows.slice(0, 2),
                total: 4,
                totalKnown: true,
            });
            expect(await catalog.load(params, 1, signal)).toMatchObject({
                data: rows.slice(2),
                total: 4,
                totalKnown: true,
            });
            const page = await catalog.loadFavoritePage(params, 0, signal);
            expect(page).toMatchObject({ totalKnown: false, malformed: true });
            expect(
                stalkerFavoritePageComplete(page, 0, undefined)
            ).toBeUndefined();
        }
    );
});
