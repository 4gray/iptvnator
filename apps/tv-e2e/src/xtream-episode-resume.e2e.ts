import { expect, test } from '@playwright/test';
import { addSource, cardAction, nav, start } from './helpers';
import { prepareLiveMedia } from './live-media';
import { snapshot } from './library-fixtures';
import type { Media, UserData } from '@iptvnator/tv/util';

test('saved Xtream episodes persist the verified stream and retain it when coordinates later collide', async ({
    page,
}) => {
    let duplicates = false;
    await start(page);
    await page.route('**/xtream?**', async (route) => {
        const action = new URL(route.request().url()).searchParams.get(
            'action'
        );
        if (action === 'get_series')
            return route.fulfill({
                json: {
                    payload: [
                        { series_id: 42, name: 'Synthetic series', tmdb: 100 },
                    ],
                },
            });
        if (action === 'get_series_info')
            return route.fulfill({
                json: {
                    payload: {
                        info: { name: 'Synthetic series', tmdb: 100 },
                        episodes: {
                            '1': (duplicates ? [72, 73] : [72]).map((id) => ({
                                id,
                                season: 1,
                                episode_num: 1,
                                title: 'Synthetic episode',
                                container_extension: 'mp4',
                            })),
                        },
                    },
                },
            });
        return route.fallback();
    });
    await addSource(page, 'xtream', { name: 'Synthetic portal' });
    const id = await page.evaluate(async () => {
        const db = await new Promise<IDBDatabase>((resolve) => {
            const r = indexedDB.open('iptvnator-tv-user-data');
            r.onsuccess = () => resolve(r.result);
        });
        let id = '';
        await new Promise<void>((resolve, reject) => {
            const tx = db.transaction('state', 'readwrite');
            const store = tx.objectStore('state');
            const r = store.get('user');
            r.onsuccess = () => {
                const saved = r.result as { data: UserData };
                const source = saved.data.sources[0];
                const parent: Media = {
                    id: JSON.stringify([source.id, 'xtream', 'series', '42']),
                    sourceId: source.id,
                    providerId: '42',
                    kind: 'series',
                    title: 'Synthetic series',
                    raw: { sharedFavoriteHints: { tmdbId: '100' } },
                };
                id = JSON.stringify([
                    source.id,
                    'xtream',
                    'episode',
                    '42:1:71',
                ]);
                const item: Media = {
                    id,
                    sourceId: source.id,
                    providerId: '71',
                    kind: 'episode',
                    title: 'Synthetic episode',
                    parentId: parent.id,
                    parentSeries: parent,
                    seriesTitle: parent.title,
                    season: 1,
                    episode: 1,
                    raw: { container_extension: 'mp4' },
                };
                const progress = {
                    item,
                    // Seek restoration is validated separately in resume.e2e.ts.
                    seconds: 0,
                    duration: 100,
                    updated: 1,
                };
                saved.data.history = [progress];
                saved.data.positions = { [id]: progress };
                store.put(saved, 'user');
            };
            tx.oncomplete = () => resolve();
            tx.onerror = tx.onabort = () =>
                reject(new Error('Synthetic seed failed'));
        });
        db.close();
        return id;
    });
    for (const repeated of [false, true]) {
        duplicates = repeated;
        await page.reload();
        const video = await prepareLiveMedia(page);
        await nav(page, 'History');
        await cardAction(page, page.locator('.resume-card').first());
        await expect
            .poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime))
            .toBeGreaterThan(0.1);
        await expect(page.getByRole('alert')).toHaveCount(0);
        expect(
            decodeURIComponent((await video.getAttribute('src')) ?? '')
        ).toContain('/72.mp4');
        await expect
            .poll(
                async () => (await snapshot(page)).positions[id].item.providerId
            )
            .toBe('72');
        await page.keyboard.press('Escape');
        expect((await snapshot(page)).positions[id].item.id).toBe(id);
    }
});
