import { expect, test } from '@playwright/test';
import { addSource, moreAction, nav, start } from './helpers';
import { snapshot } from './library-fixtures';
import type { Media, UserData } from '@iptvnator/tv/util';
import { prepareLiveMedia } from './live-media';

for (const action of [
    'settled',
    'sparse',
    'play',
    'watched',
    'reset',
    'first-play',
    'ordered',
    'local-remove',
] as const) {
    const localRemoval = action === 'local-remove';
    const firstPlayback = action === 'first-play';
    const detailOnlyIdentity = action !== 'sparse';
    const fast = !['settled', 'sparse'].includes(action);
    test(
        firstPlayback
            ? 'first-time movie playback does not wait for optional details'
            : fast
              ? `a ${action} action during movie enrichment preserves the borrowed record`
              : detailOnlyIdentity
                ? 'movie detail enrichment separates an initially borrowed resume key'
                : 'a sparse favorite toggle preserves both conflicting archived movies',
        async ({ page }) => {
            let holdDetails = false;
            let blocked = false;
            let release!: () => void;
            const gate = new Promise<void>((resolve) => {
                release = resolve;
            });
            let watchBlocked = false;
            let releaseWatch!: () => void;
            const watchGate = new Promise<void>((resolve) => {
                releaseWatch = resolve;
            });
            await start(page);
            await page.route('**/xtream?**', async (route) => {
                const requestAction = new URL(
                    route.request().url()
                ).searchParams.get('action');
                if (requestAction === 'get_vod_streams')
                    return route.fulfill({
                        json: {
                            payload: [
                                {
                                    stream_id: 42,
                                    name: 'Synthetic current movie',
                                    container_extension: 'mp4',
                                },
                            ],
                        },
                    });
                if (requestAction === 'get_vod_info') {
                    if (holdDetails && (!blocked || firstPlayback)) {
                        blocked = true;
                        await gate;
                    } else if (
                        holdDetails &&
                        action === 'ordered' &&
                        !watchBlocked
                    ) {
                        watchBlocked = true;
                        await watchGate;
                    }
                    return route.fulfill({
                        json: {
                            payload: {
                                info: {
                                    name: 'Synthetic current movie',
                                    tmdb: detailOnlyIdentity ? 300 : undefined,
                                },
                                movie_data: {
                                    stream_id: 42,
                                    container_extension: 'mp4',
                                },
                            },
                        },
                    });
                }
                return route.fallback();
            });
            await addSource(page, 'xtream', {
                name: 'Synthetic identity portal',
            });
            const ids = await page.evaluate(
                async ({ detailOnlyIdentity, firstPlayback, localRemoval }) => {
                    const db = await new Promise<IDBDatabase>((resolve) => {
                        const r = indexedDB.open('iptvnator-tv-user-data');
                        r.onsuccess = () => resolve(r.result);
                    });
                    const ids: string[] = [];
                    await new Promise<void>((resolve, reject) => {
                        const tx = db.transaction('state', 'readwrite');
                        const store = tx.objectStore('state');
                        const r = store.get('user');
                        r.onsuccess = () => {
                            const saved = r.result as { data: UserData };
                            const source = saved.data.sources[0];
                            const base = JSON.stringify([
                                source.id,
                                'xtream',
                                'movie',
                                '42',
                            ]);
                            const items = [100, 200].map(
                                (tmdb, index): Media => ({
                                    id: index
                                        ? 'synthetic-replacement-key'
                                        : base,
                                    viewingBaseId: index ? base : undefined,
                                    sourceId: source.id,
                                    providerId: '42',
                                    kind: 'movie',
                                    title: `Synthetic archived movie ${index + 1}`,
                                    raw: {
                                        tmdb,
                                        sharedFavoriteIncarnation:
                                            detailOnlyIdentity
                                                ? index
                                                    ? 'current'
                                                    : 'retired'
                                                : undefined,
                                    },
                                })
                            );
                            ids.push(...items.map((item) => item.id));
                            if (localRemoval) {
                                saved.data.favorites = [items[1]];
                                saved.data.favoritesMode = 'local';
                            } else if (detailOnlyIdentity) {
                                source.libraryId = 'synthetic-library';
                                saved.data.favoritesMode = 'shared';
                                saved.data.favoritesConsent =
                                    'synthetic-consent';
                                saved.data.sharedFavoriteContexts = {
                                    [source.libraryId]: {
                                        sourceId: source.libraryId,
                                        provider: 'xtream',
                                        sourceIncarnation: 'current',
                                    },
                                };
                            } else saved.data.favorites = items;
                            saved.data.positions = firstPlayback
                                ? {}
                                : Object.fromEntries(
                                      items.map((item, index) => [
                                          item.id,
                                          {
                                              item,
                                              seconds: index ? 40 : 20,
                                              duration: 100,
                                              updated: index + 1,
                                          },
                                      ])
                                  );
                            store.put(saved, 'user');
                        };
                        tx.oncomplete = () => resolve();
                        tx.onerror = tx.onabort = () =>
                            reject(new Error('Synthetic movie seed failed'));
                    });
                    db.close();
                    return ids;
                },
                { detailOnlyIdentity, firstPlayback, localRemoval }
            );
            await page.reload();
            if (fast) await prepareLiveMedia(page);
            await nav(page, 'Movies');
            holdDetails = fast;
            await page.locator('.poster-card').first().click();
            await expect(
                page.getByRole('heading', {
                    name: 'Synthetic current movie',
                    exact: true,
                })
            ).toBeVisible();
            if (fast) {
                try {
                    await expect.poll(() => blocked).toBe(true);
                    if (localRemoval) {
                        await expect(
                            page.locator('[data-focus="favorite"]')
                        ).toHaveAttribute('aria-pressed', 'true');
                        await page.locator('[data-focus="favorite"]').click();
                        await expect(page.getByRole('alert')).toContainText(
                            'identity changed'
                        );
                        expect((await snapshot(page)).favorites).toHaveLength(
                            1
                        );
                    } else if (action === 'ordered') {
                        await moreAction(page, 'Mark watched');
                        await expect.poll(() => watchBlocked).toBe(true);
                        await moreAction(page, 'Reset progress');
                        // Leave the older lookup paused while the later action can complete.
                        await page.waitForTimeout(500);
                        releaseWatch();
                        await expect
                            .poll(
                                async () =>
                                    Object.values(
                                        (await snapshot(page)).positions
                                    ).find((p) => !ids.includes(p.item.id))
                                        ?.revision
                            )
                            .toBe(2);
                        const current = Object.values(
                            (await snapshot(page)).positions
                        ).find((p) => !ids.includes(p.item.id));
                        expect(current).toMatchObject({
                            reset: true,
                            watched: false,
                        });
                        await expect(
                            page.locator('[data-focus="detail-play"]')
                        ).toContainText('Watch now');
                    } else if (action === 'watched')
                        await moreAction(page, 'Mark watched');
                    else if (!localRemoval)
                        await page
                            .locator(
                                `[data-focus="${action === 'reset' ? 'detail-start-over' : 'detail-play'}"]`
                            )
                            .click();
                    if (firstPlayback)
                        await expect
                            .poll(() =>
                                page
                                    .locator('video')
                                    .evaluate(
                                        (video: HTMLVideoElement) =>
                                            video.currentTime
                                    )
                            )
                            .toBeGreaterThan(0.1);
                    else if (!localRemoval)
                        await expect
                            .poll(async () =>
                                Object.keys(
                                    (await snapshot(page)).positions
                                ).some((id) => !ids.includes(id))
                            )
                            .toBe(true);
                    if (action === 'watched')
                        await expect(
                            page.locator('[data-focus="detail-play"]')
                        ).toContainText('Watch again');
                } finally {
                    releaseWatch();
                    release();
                }
            } else if (detailOnlyIdentity) {
                await expect(
                    page.locator('[data-focus="detail-play"]')
                ).not.toContainText('Resume');
                await moreAction(page, 'Mark watched');
                await moreAction(page, 'Reset progress');
            } else {
                await expect(
                    page.locator('[data-focus="favorite"]')
                ).toHaveAttribute('aria-pressed', 'false');
                const archive = (await snapshot(page)).favorites;
                await page.locator('[data-focus="favorite"]').click();
                await expect(page.getByRole('alert')).toContainText(
                    /identity.*(confirmed|ambiguous)/i
                );
                expect((await snapshot(page)).favorites).toEqual(archive);
            }
            const saved = await snapshot(page);
            if (!firstPlayback) {
                expect(saved.positions[ids[0]].seconds).toBe(20);
                expect(saved.positions[ids[1]].seconds).toBe(40);
            }
            if (detailOnlyIdentity && !fast)
                expect(
                    Object.entries(saved.positions).some(
                        ([id, p]) => !ids.includes(id) && p.reset
                    )
                ).toBe(true);
            else if (!detailOnlyIdentity)
                expect(
                    saved.favorites.filter((item) => ids.includes(item.id))
                ).toHaveLength(2);
        }
    );
}
