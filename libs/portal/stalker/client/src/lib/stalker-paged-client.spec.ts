import { vi } from 'vitest';
import { StalkerPagedCatalog } from './stalker-paged-client';

describe('StalkerPagedCatalog', () => {
    const params = { type: 'vod' };
    const signal = new AbortController().signal;

    it('reuses overlapping pages until the catalog is cleared', async () => {
        const send = vi.fn(async ({ p }: Record<string, string | number>) => ({
            js: {
                data: p === 1 ? [{ id: 1 }, { id: 2 }, { id: 3 }] : [{ id: 4 }],
                total_items: '4',
                max_page_items: '3',
            },
        }));
        const catalog = new StalkerPagedCatalog(send, 2);
        await catalog.load(params, 0, signal);
        await expect(catalog.load(params, 1, signal)).resolves.toEqual({
            data: [{ id: 3 }, { id: 4 }],
            total: 4,
            totalKnown: true,
            pageSize: 2,
        });
        expect(send).toHaveBeenCalledTimes(2);
        catalog.clear();
        await catalog.load(params, 0, signal);
        expect(send).toHaveBeenCalledTimes(3);
    });

    it('distinguishes an unknown total from an empty catalog', async () => {
        const catalog = new StalkerPagedCatalog(async () => ({
            js: [null, { id: 1 }],
        }));
        await expect(catalog.load(params, 0, signal)).resolves.toEqual({
            data: [{ id: 1 }],
            total: 1,
            totalKnown: false,
            pageSize: 1,
        });
    });

    it('rejects invalid responses instead of caching an empty page', async () => {
        const send = vi.fn()
            .mockResolvedValueOnce({ js: { data: null } })
            .mockResolvedValueOnce({ js: { data: [], total_items: 0 } });
        const catalog = new StalkerPagedCatalog(send);
        await expect(catalog.load(params, 0, signal)).rejects.toThrow(
            'Invalid Stalker catalog response.'
        );
        await expect(catalog.load(params, 0, signal)).resolves.toMatchObject({
            data: [],
            total: 0,
            totalKnown: true,
        });
    });
});
