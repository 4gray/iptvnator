import { expect, type Page, test } from '@playwright/test';
import {
    addSource,
    backFromPlayback,
    disableUpNextAndAutoplay,
    nav,
    start,
} from './helpers';

interface SavedEpisode {
    seconds: number;
    duration: number;
    item: {
        kind: string;
        providerId: string;
        parentSeries?: unknown;
        raw: Record<string, unknown>;
    };
}

async function savedEpisode(
    page: Page,
    makeSparse = false
): Promise<SavedEpisode | undefined> {
    return page.evaluate(
        (edit) =>
            new Promise<SavedEpisode | undefined>((resolve, reject) => {
                const open = indexedDB.open('iptvnator-tv-user-data', 1);
                open.onerror = () => reject(open.error);
                open.onsuccess = () => {
                    const db = open.result;
                    const tx = db.transaction(
                        'state',
                        edit ? 'readwrite' : 'readonly'
                    );
                    const store = tx.objectStore('state');
                    const request = store.get('user');
                    let savedEpisode: SavedEpisode | undefined;
                    request.onsuccess = () => {
                        const saved = request.result;
                        if (!saved) return;
                        const data = saved.data as {
                            history: SavedEpisode[];
                            positions: Record<string, SavedEpisode>;
                        };
                        savedEpisode = Object.values(data.positions).find(
                            (p) =>
                                p.item.kind === 'episode' &&
                                p.item.providerId === '42'
                        );
                        if (!edit || !savedEpisode) return;
                        for (const p of [
                            ...data.history,
                            ...Object.values(data.positions),
                        ]) {
                            if (
                                p.item.kind !== 'episode' ||
                                p.item.providerId !== '42'
                            )
                                continue;
                            p.seconds = 3;
                            p.duration = 30;
                            p.item.raw = { syntheticPreserved: true };
                            delete p.item.parentSeries;
                        }
                        store.put(saved, 'user');
                    };
                    tx.oncomplete = () => {
                        db.close();
                        resolve(savedEpisode);
                    };
                    tx.onerror = () => {
                        db.close();
                        reject(tx.error);
                    };
                };
            }),
        makeSparse
    );
}

for (const initiallyMissingFormat of [false, true]) {
    test(
        'restored episode uses the exact file extension and preserves progress on failure: ' +
            initiallyMissingFormat,
        async ({ page }) => {
            let missing = false;
            await start(page);
            await disableUpNextAndAutoplay(page);
            await page.route('**/xtream?**', (route) => {
                const query = new URL(route.request().url()).searchParams;
                if (query.get('action') === 'get_series')
                    return route.fulfill({
                        json: {
                            payload: [
                                {
                                    series_id: 123,
                                    name: 'Synthetic series',
                                    cover: '',
                                },
                            ],
                        },
                    });
                if (query.get('action') !== 'get_series_info')
                    return route.fallback();
                if (query.get('series_id') !== '123') return route.abort();
                return route.fulfill({
                    json: {
                        payload: {
                            info: {},
                            episodes: {
                                '1': [
                                    {
                                        id: '99',
                                        season: 1,
                                        episode_num: 1,
                                        title: 'Other synthetic episode',
                                        container_extension: 'mp4',
                                    },
                                    {
                                        id: '42',
                                        season: 1,
                                        episode_num: 2,
                                        title: 'Exact synthetic episode',
                                        container_extension: missing
                                            ? undefined
                                            : 'mkv',
                                    },
                                ],
                                '2': [
                                    {
                                        id: '42',
                                        season: 2,
                                        episode_num: 1,
                                        title: 'Same ID, other season',
                                        container_extension: 'mp4',
                                    },
                                ],
                            },
                        },
                    },
                });
            });
            await addSource(page, 'xtream');
            await nav(page, 'Series');
            await page.locator('.poster-card').first().click();
            await page
                .locator('.episode')
                .filter({ hasText: 'Exact synthetic episode' })
                .click();
            const video = page.locator('video');
            await expect
                .poll(() =>
                    video.evaluate((v: HTMLVideoElement) => v.currentTime)
                )
                .toBeGreaterThan(0.1);
            await backFromPlayback(page);
            await expect
                .poll(
                    async () =>
                        (await savedEpisode(page))?.item.raw.container_extension
                )
                .toBe('mkv');
            await savedEpisode(page, true);
            await page.reload();
            const resume = page.locator('[data-focus="hero-resume"]');
            await expect(resume).toContainText('Continue watching');
            missing = initiallyMissingFormat;
            const retry = page.getByRole('button', {
                name: 'Retry playback',
                exact: true,
            });
            if (missing) {
                await resume.click();
                await expect(retry).toBeVisible();
                const retained = await savedEpisode(page);
                expect(retained?.seconds).toBe(3);
                expect(retained?.duration).toBe(30);
                expect(retained?.item.raw).toEqual({
                    syntheticPreserved: true,
                });
                await expect(
                    page.locator('.native-player.fullscreen')
                ).toHaveCount(0);
                missing = false;
            }
            const requested = page.waitForRequest((request) =>
                /\/series\/[^/]+\/[^/]+\/42\.mkv$/.test(
                    new URL(request.url()).pathname
                )
            );
            await (initiallyMissingFormat ? retry : resume).click();
            await requested;
            await expect
                .poll(() =>
                    video.evaluate((v: HTMLVideoElement) => v.currentTime)
                )
                .toBeGreaterThan(3);
            await expect(
                page.locator('.native-player.fullscreen')
            ).toBeVisible();
            await expect(retry).toHaveCount(0);
            await expect
                .poll(
                    async () =>
                        (await savedEpisode(page))?.item.raw.container_extension
                )
                .toBe('mkv');
            const confirmed = await savedEpisode(page);
            expect(confirmed?.seconds).toBeGreaterThanOrEqual(3);
            expect(confirmed?.item.raw.syntheticPreserved).toBe(true);
        }
    );
}
