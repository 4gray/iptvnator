import { test } from 'node:test';
import assert from 'node:assert/strict';
import { StalkerPagedCatalog } from '@iptvnator/portal/stalker/client';

test('a 400-row provider page is exposed as forty-title TV pages', async () => {
    const catalog = new StalkerPagedCatalog(
        async (params) => ({
            js: {
                data: Array.from({ length: 425 }, (_, id) => ({ id })).slice(
                    (Number(params.p) - 1) * 400,
                    Number(params.p) * 400
                ),
                total_items: 425,
                max_page_items: 400,
            },
        }),
        40
    );
    const signal = new AbortController().signal;
    const ids: unknown[] = [];
    for (let page = 0; page < 11; page++) {
        const result = await catalog.load({ type: 'vod' }, page, signal);
        assert.equal(result.pageSize, 40);
        assert.ok(result.data.length <= 40);
        ids.push(...result.data.map((row) => row.id));
    }
    assert.deepEqual(
        ids,
        Array.from({ length: 425 }, (_, id) => id)
    );
    const cancelled = new AbortController();
    cancelled.abort();
    await assert.rejects(catalog.load({ type: 'vod' }, 0, cancelled.signal), {
        name: 'AbortError',
    });
});

test('a cancelled Stalker response that ignores abort does not seed the page cache', async () => {
    let release!: (value: unknown) => void;
    let calls = 0;
    const controller = new AbortController();
    const catalog = new StalkerPagedCatalog(async () => {
        calls++;
        if (calls === 1)
            return new Promise((resolve) => {
                release = resolve;
            });
        return {
            js: { data: [{ id: 'new' }], total_items: 1, max_page_items: 400 },
        };
    }, 40);
    const first = catalog.load({ type: 'vod' }, 0, controller.signal);
    controller.abort();
    release({
        js: { data: [{ id: 'old' }], total_items: 1, max_page_items: 400 },
    });
    await assert.rejects(first, { name: 'AbortError' });
    const second = await catalog.load(
        { type: 'vod' },
        0,
        new AbortController().signal
    );
    assert.equal(calls, 2);
    assert.equal(second.data[0].id, 'new');
});
