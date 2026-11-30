import { expect, test } from '@playwright/test';
import { addSource, moreAction, nav, start } from './helpers';
import { snapshot } from './library-fixtures';
import { prepareLiveMedia } from './live-media';
import type { Media, UserData } from '@iptvnator/tv/util';

for (const lookup of [
    'failed',
    'unconfirmed',
    'wrong-stream',
    'conflicting-hints',
])
    for (const action of ['play', 'watched', 'reset', 'start-over'])
        test(`${action} cannot write a borrowed movie key after ${lookup} identity lookup`, async ({
            page,
        }) => {
            let hold = false;
            let blocked = false;
            let release!: () => void;
            const gate = new Promise<void>((resolve) => {
                release = resolve;
            });
            await start(page);
            await page.route('**/xtream?**', async (route) => {
                const request = new URL(route.request().url()).searchParams.get(
                    'action'
                );
                if (request === 'get_vod_streams')
                    return route.fulfill({
                        json: {
                            payload: [
                                {
                                    stream_id: 42,
                                    name: 'Synthetic catalog movie',
                                    year: '2020',
                                    container_extension: 'mp4',
                                },
                            ],
                        },
                    });
                if (request !== 'get_vod_info' || !hold)
                    return route.fallback();
                if (!blocked) {
                    blocked = true;
                    await gate;
                } else if (lookup === 'failed') return route.abort();
                return route.fulfill({
                    json: {
                        payload: {
                            info: {
                                year: '2020',
                                ...([
                                    'wrong-stream',
                                    'conflicting-hints',
                                ].includes(lookup)
                                    ? { tmdb: 100 }
                                    : {}),
                            },
                            movie_data: {
                                stream_id: lookup === 'wrong-stream' ? 99 : 42,
                                ...(lookup === 'conflicting-hints'
                                    ? { tmdb_id: 200 }
                                    : {}),
                                container_extension: 'mp4',
                            },
                        },
                    },
                });
            });
            await addSource(page, 'xtream', { name: 'Synthetic portal' });
            await page.evaluate(async () => {
                const db = await new Promise<IDBDatabase>((resolve) => {
                    const r = indexedDB.open('iptvnator-tv-user-data');
                    r.onsuccess = () => resolve(r.result);
                });
                await new Promise<void>((resolve, reject) => {
                    const tx = db.transaction('state', 'readwrite');
                    const store = tx.objectStore('state');
                    const r = store.get('user');
                    r.onsuccess = () => {
                        const saved = r.result as { data: UserData };
                        const source = saved.data.sources[0];
                        const item: Media = {
                            id: JSON.stringify([
                                source.id,
                                'xtream',
                                'movie',
                                '42',
                            ]),
                            sourceId: source.id,
                            providerId: '42',
                            kind: 'movie',
                            title: 'Synthetic original movie',
                            raw: {
                                stream_id: 42,
                                tmdb_id: 100,
                                year: '2020',
                                container_extension: 'mp4',
                            },
                        };
                        const progress = {
                            item,
                            seconds: 75,
                            duration: 300,
                            updated: 1,
                        };
                        saved.data.history = [progress];
                        saved.data.positions = { [item.id]: progress };
                        saved.data.favorites = [];
                        store.put(saved, 'user');
                    };
                    tx.oncomplete = () => resolve();
                    tx.onerror = tx.onabort = () =>
                        reject(new Error('Synthetic seed failed'));
                });
                db.close();
            });
            await page.reload();
            await prepareLiveMedia(page);
            await nav(page, 'Movies');
            hold = true;
            await page.locator('.poster-card').first().click();
            try {
                await expect.poll(() => blocked).toBe(true);
                await expect(
                    page.locator('[data-focus="detail-play"]')
                ).toContainText('Resume');
                const before = await snapshot(page);
                if (action === 'play' || action === 'start-over')
                    await page
                        .locator(
                            `[data-focus="${action === 'play' ? 'detail-play' : 'detail-start-over'}"]`
                        )
                        .click();
                else
                    await moreAction(
                        page,
                        action === 'watched' ? 'Mark watched' : 'Reset progress'
                    );
                await expect(page.getByRole('alert')).toContainText(
                    action === 'play'
                        ? 'Playback could not be resolved'
                        : 'Viewing status could not be resolved'
                );
                expect((await snapshot(page)).positions).toEqual(
                    before.positions
                );
            } finally {
                release();
            }
        });
