import { expect, test } from '@playwright/test';
import { addSource, nav, start } from './helpers';
import { snapshot } from './library-fixtures';
import type { UserData } from '@iptvnator/tv/util';

for (const { kind, confirmed } of [
    { kind: 'movie', confirmed: false },
    { kind: 'movie', confirmed: true },
    { kind: 'series', confirmed: false },
    { kind: 'series', confirmed: true },
] as const)
    test(`ambiguous TV-only ${kind} saves ${confirmed ? 'use verified details without duplicates' : 'leave the archive unchanged without proof'}`, async ({
        page,
    }) => {
        await start(page);
        await addSource(page, 'xtream', { name: 'Synthetic portal' });
        const app = page.url();
        await page.route(app, (route) =>
            route.fulfill({ contentType: 'text/html', body: '<html></html>' })
        );
        await page.reload();
        await page.evaluate(async (kind) => {
            const db = await new Promise<IDBDatabase>((resolve) => {
                const request = indexedDB.open('iptvnator-tv-user-data');
                request.onsuccess = () => resolve(request.result);
            });
            await new Promise<void>((resolve, reject) => {
                const tx = db.transaction('state', 'readwrite');
                const store = tx.objectStore('state');
                const request = store.get('user');
                request.onsuccess = () => {
                    const saved = request.result as { data: UserData };
                    const source = saved.data.sources[0];
                    saved.data.favorites = [100, 200].map((tmdb_id) => ({
                        id: `synthetic-archive-${tmdb_id}`,
                        sourceId: source.id,
                        providerId: '42',
                        kind,
                        title: `Synthetic archived ${kind} ${tmdb_id}`,
                        raw: { tmdb_id },
                    }));
                    store.put(saved, 'user');
                };
                tx.oncomplete = () => resolve();
                tx.onerror = tx.onabort = () =>
                    reject(Error('Synthetic archive write failed'));
            });
            db.close();
        }, kind);
        await page.unroute(app);
        let detailReads = 0;
        let release!: () => void;
        const gate = new Promise<void>((resolve) => {
            release = resolve;
        });
        await page.route('**/xtream?**', async (route) => {
            const action = new URL(route.request().url()).searchParams.get(
                'action'
            );
            if (
                action === (kind === 'movie' ? 'get_vod_streams' : 'get_series')
            )
                return route.fulfill({
                    json: {
                        payload: [
                            {
                                stream_id: 42,
                                series_id: 42,
                                name: `Synthetic sparse ${kind}`,
                                container_extension: 'mp4',
                            },
                        ],
                    },
                });
            if (
                action !==
                (kind === 'movie' ? 'get_vod_info' : 'get_series_info')
            )
                return route.fallback();
            detailReads++;
            await gate;
            return route.fulfill({
                json: {
                    payload: {
                        info: confirmed ? { tmdb_id: 100 } : {},
                        movie_data: {
                            stream_id: 42,
                            container_extension: 'mp4',
                        },
                    },
                },
            });
        });
        await page.reload();
        await nav(page, kind === 'movie' ? 'Movies' : 'Series');
        const beforeOpen = detailReads;
        await page.locator('.poster-card').first().click();
        try {
            await expect.poll(() => detailReads).toBeGreaterThan(beforeOpen);
            await expect(
                page.locator('[data-focus="favorite"]')
            ).toHaveAttribute('aria-pressed', 'false');
            const beforeSave = detailReads;
            await page.locator('[data-focus="favorite"]').click();
            await expect.poll(() => detailReads).toBeGreaterThan(beforeSave);
            release();
            if (confirmed)
                await expect(
                    page.locator('[data-focus="favorite"]')
                ).toHaveAttribute('aria-pressed', 'true');
            else
                await expect(page.getByRole('alert')).toContainText(
                    /identity.*(confirmed|ambiguous)/i
                );
            await expect
                .poll(async () => (await snapshot(page)).favorites.length)
                .toBe(2);
        } finally {
            release();
        }
    });
