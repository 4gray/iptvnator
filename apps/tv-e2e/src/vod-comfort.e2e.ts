import { expect, Page, test } from '@playwright/test';
import {
    backFromPlayback,
    addSource,
    cardAction,
    chooseTv,
    disableUpNextAndAutoplay,
    forgetStoredLists,
    moreAction,
    nav,
    start,
} from './helpers';

async function editSaved(
    page: Page,
    edit: 'complete' | 'historical' | 'historical-complete'
) {
    await page.evaluate(
        (action) =>
            new Promise<void>((resolve, reject) => {
                const r = indexedDB.open('iptvnator-tv-user-data', 1);
                r.onsuccess = () => {
                    const db = r.result;
                    const tx = db.transaction('state', 'readwrite');
                    const store = tx.objectStore('state');
                    const read = store.get('user');
                    read.onsuccess = () => {
                        const saved = read.result;
                        saved.data.retainedExtension = { synthetic: 7 };
                        for (const p of [
                            ...saved.data.history,
                            ...Object.values(saved.data.positions),
                        ] as {
                            seconds: number;
                            duration: number;
                            item: Record<string, unknown>;
                        }[]) {
                            p.seconds = action === 'historical' ? 600 : 3240;
                            p.duration = 3600;
                            if (action !== 'complete')
                                delete p.item.parentSeries;
                            if (action === 'historical-complete')
                                delete p.item.seriesTitle;
                        }
                        store.put(saved, 'user');
                    };
                    tx.oncomplete = () => {
                        db.close();
                        resolve();
                    };
                    tx.onerror = () => {
                        db.close();
                        reject(Error('Synthetic save failed'));
                    };
                };
            }),
        edit
    );
}
async function playMovie(page: Page) {
    await start(page);
    await addSource(page, 'xtream');
    await nav(page, 'Movies');
    await page.locator('.poster-card').first().click();
    await page.locator('[data-focus="detail-play"]').click();
    await expect
        .poll(() =>
            page
                .locator('video')
                .evaluate((v: HTMLVideoElement) => v.currentTime)
        )
        .toBeGreaterThan(0.1);
}
test('TV VOD comfort completed movie never says Resume after historical schema-1 reload', async ({
    page,
}) => {
    await playMovie(page);
    await backFromPlayback(page);
    await editSaved(page, 'complete');
    await page.reload();
    await nav(page, 'Movies');
    await page.locator('.poster-card').first().click();
    await expect(page.locator('[data-focus="detail-play"]')).toContainText(
        'Watch again'
    );
    await expect(page.locator('.watch-status').first()).toContainText(
        'Watched'
    );
});

test('TV VOD comfort clears a failed checkpoint after marking the movie watched', async ({
    page,
}) => {
    await playMovie(page);
    await page.evaluate(() => {
        const put = IDBObjectStore.prototype.put;
        IDBObjectStore.prototype.put = function () {
            IDBObjectStore.prototype.put = put;
            throw new DOMException('Synthetic quota', 'QuotaExceededError');
        };
    });
    await backFromPlayback(page);
    const retry = page.getByRole('button', { name: 'Retry saving progress' });
    await expect(retry).toBeVisible();
    await moreAction(page, 'Mark watched');
    await expect(page.locator('[data-focus="detail-play"]')).toContainText(
        'Watch again'
    );
    await expect(retry).toHaveCount(0);
});

async function syntheticSeries(page: Page, nextStill?: string) {
    await page.route('**/xtream?**', async (route) => {
        const action = new URL(route.request().url()).searchParams.get(
            'action'
        );
        if (action === 'get_series_info')
            return route.fulfill({
                json: {
                    payload: {
                        info: {
                            plot: 'An invented journey between two seasons.',
                        },
                        episodes: {
                            '0': [
                                {
                                    id: '80000',
                                    season: 0,
                                    episode_num: 1,
                                    title: 'Synthetic extra',
                                    container_extension: 'mp4',
                                },
                            ],
                            '1': [
                                {
                                    id: '81001',
                                    season: 1,
                                    episode_num: 1,
                                    title: 'Departure',
                                    container_extension: 'mp4',
                                },
                                {
                                    id: '81007',
                                    season: 1,
                                    episode_num: 4,
                                    title: 'The crossing',
                                    info: { movie_image: nextStill },
                                    container_extension: 'mp4',
                                },
                            ],
                            '2': [
                                {
                                    id: '99003',
                                    season: 2,
                                    episode_num: 1,
                                    title: 'Arrival',
                                    container_extension: 'mp4',
                                },
                            ],
                        },
                    },
                },
            });
        if (action !== 'get_series') return route.fallback();
        const response = await route.fetch();
        const json = await response.json();
        json.payload.forEach((r: Record<string, unknown>, i: number) => {
            r.name = `Synthetic Journey ${i + 1}`;
            r.cover = '';
        });
        await route.fulfill({ response, json });
    });
}
async function endedUnknown(page: Page) {
    await page.locator('video').evaluate((v: HTMLVideoElement) => {
        v.pause();
        Object.defineProperty(v, 'duration', {
            configurable: true,
            value: Infinity,
        });
        Object.defineProperty(v, 'ended', { configurable: true, value: true });
        v.dispatchEvent(new Event('ended'));
        v.addEventListener(
            'loadstart',
            () => {
                Reflect.deleteProperty(v, 'duration');
                Reflect.deleteProperty(v, 'ended');
            },
            { once: true }
        );
    });
}

test('TV VOD comfort manual marks commit before display, recover from quota and preserve schema-1 data', async ({
    page,
}) => {
    await playMovie(page);
    await backFromPlayback(page);
    await editSaved(page, 'historical');
    await page.reload();
    await nav(page, 'Movies');
    await page.locator('.poster-card').first().click();
    await page.getByRole('button', { name: 'Add to favorites' }).click();
    await expect(
        page.getByRole('button', { name: 'Saved', exact: false }).first()
    ).toBeVisible();
    await page.evaluate(() => {
        const put = IDBObjectStore.prototype.put;
        window.addEventListener(
            'release-quota',
            () => {
                IDBObjectStore.prototype.put = put;
            },
            { once: true }
        );
        IDBObjectStore.prototype.put = function () {
            throw new DOMException('Synthetic quota', 'QuotaExceededError');
        };
    });
    await moreAction(page, 'Mark watched');
    await expect(
        page.getByRole('button', { name: 'Retry viewing status' })
    ).toBeVisible();
    await expect(page.locator('[data-focus="detail-play"]')).toContainText(
        'Resume'
    );
    await page.evaluate(() => window.dispatchEvent(new Event('release-quota')));
    await page.getByRole('button', { name: 'Retry viewing status' }).click();
    await expect(page.locator('[data-focus="detail-play"]')).toContainText(
        'Watch again'
    );
    await moreAction(page, 'Reset progress');
    // The ⋯ menu returns focus to its opener.
    await expect(page.locator('[data-focus="detail-more"]')).toBeFocused();
    await expect(page.locator('[data-focus="detail-play"]')).toContainText(
        'Watch now'
    );
    await page.reload();
    await nav(page, 'Movies');
    await page.locator('.poster-card').first().click();
    await expect(page.locator('[data-focus="detail-play"]')).toContainText(
        'Watch now'
    );
    await expect(
        page.getByRole('button', { name: 'Saved', exact: false }).first()
    ).toBeVisible();
    const retained = await page.evaluate(
        () =>
            new Promise<boolean>((resolve) => {
                const r = indexedDB.open('iptvnator-tv-user-data', 1);
                r.onsuccess = () => {
                    const db = r.result;
                    const read = db
                        .transaction('state')
                        .objectStore('state')
                        .get('user');
                    read.onsuccess = () => {
                        const saved = read.result;
                        const p = Object.values(saved.data.positions)[0] as {
                            seconds: number;
                            reset: boolean;
                        };
                        resolve(
                            saved.version === 1 &&
                                saved.data.retainedExtension.synthetic === 7 &&
                                p.seconds === 600 &&
                                p.reset
                        );
                        db.close();
                    };
                };
            })
    );
    expect(retained).toBe(true);
});

test('TV Up next keeps focus on the progress warning until recovery', async ({
    page,
}) => {
    await start(page);
    await syntheticSeries(page);
    await addSource(page, 'xtream');
    await nav(page, 'Series');
    await page.locator('.poster-card').first().click();
    await page.locator('[data-focus="detail-play"]').click();
    const card = page.locator('[data-focus="player-up-next"]');
    await expect(card).toBeFocused();

    const video = page.locator('video');
    await video.evaluate((element: HTMLVideoElement) => {
        element.loop = true;
        const put = IDBObjectStore.prototype.put;
        IDBObjectStore.prototype.put = function () {
            IDBObjectStore.prototype.put = put;
            throw new DOMException('Synthetic quota', 'QuotaExceededError');
        };
        element.dispatchEvent(new Event('pause'));
    });
    const retry = page.getByRole('button', { name: 'Retry saving progress' });
    await expect(retry).toBeVisible();
    await expect(card).toHaveCount(0);
    await expect(retry).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(retry).toHaveCount(0);
    await expect(card).toBeVisible();
    await page.evaluate(
        () =>
            new Promise<void>((resolve) =>
                requestAnimationFrame(() =>
                    requestAnimationFrame(() => resolve())
                )
            )
    );
    await expect(page.locator('[data-focus="player-toggle"]')).toBeFocused();
});

for (const warningFocused of [true, false]) {
    test(`TV checkpoint recovery after an episode ends preserves focus (warning focused: ${warningFocused})`, async ({
        page,
    }) => {
        await start(page);
        await disableUpNextAndAutoplay(page);
        await syntheticSeries(page);
        await addSource(page, 'xtream');
        await nav(page, 'Series');
        await page.locator('.poster-card').first().click();
        await page.locator('[data-focus="detail-play"]').click();
        const next = page.locator('[data-focus="player-next"]');
        await expect(next).toBeVisible();

        const video = page.locator('video');
        await expect
            .poll(() =>
                video.evaluate(
                    (element: HTMLVideoElement) => element.currentTime
                )
            )
            .toBeGreaterThan(0.1);
        await video.evaluate((element: HTMLVideoElement) => {
            element.loop = true;
            const put = IDBObjectStore.prototype.put;
            element.addEventListener(
                'recover-checkpoint',
                () => {
                    IDBObjectStore.prototype.put = put;
                    element.dispatchEvent(new Event('pause'));
                },
                { once: true }
            );
            IDBObjectStore.prototype.put = function () {
                throw new DOMException('Synthetic quota', 'QuotaExceededError');
            };
            element.dispatchEvent(new Event('pause'));
        });
        const retry = page.getByRole('button', {
            name: 'Retry saving progress',
        });
        await expect(retry).toBeVisible();
        const playPause = page.locator('[data-focus="player-toggle"]');
        await (warningFocused ? retry : playPause).focus();
        await video.evaluate((element: HTMLVideoElement) => {
            Object.defineProperty(element, 'ended', {
                configurable: true,
                value: true,
            });
            element.dispatchEvent(new Event('ended'));
        });
        await expect(warningFocused ? retry : next).toBeFocused();
        const back = page.locator('[data-focus="player-back"]');
        if (!warningFocused) await back.focus();
        await video.dispatchEvent('recover-checkpoint');
        await expect(retry).toHaveCount(0);
        await page.evaluate(
            () =>
                new Promise<void>((resolve) =>
                    requestAnimationFrame(() =>
                        requestAnimationFrame(() => resolve())
                    )
                )
        );
        await expect(warningFocused ? playPause : back).toBeFocused();
    });
}

test('TV Up next waits while the subtitles panel is open', async ({ page }) => {
    await start(page);
    await syntheticSeries(page);
    await addSource(page, 'xtream');
    await nav(page, 'Series');
    await page.locator('.poster-card').first().click();
    // LG's service bus, without answers: enough for the panel to open.
    await page.evaluate(() => {
        (window as unknown as Record<string, unknown>)['PalmServiceBridge'] =
            class {
                call() {
                    return undefined;
                }
                cancel() {
                    return undefined;
                }
            };
    });
    await page.locator('[data-focus="detail-play"]').click();
    const card = page.locator('[data-focus="player-up-next"]');
    await expect(card).toBeFocused();
    await page.locator('[data-focus="player-tracks"]').click();
    const panel = page.getByRole('dialog', { name: 'Subtitles and audio' });
    await expect(panel).toBeVisible();
    await expect(card).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(panel).toHaveCount(0);
    await expect(card).toBeVisible();
    await expect(page.locator('.native-player.fullscreen')).toBeVisible();

    // The episode ends behind the panel: autoplay waits until it closes.
    const eyebrow = page.locator('.player-bottom .eyebrow');
    const episode = await eyebrow.textContent();
    await page.locator('[data-focus="player-tracks"]').click();
    await expect(panel).toBeVisible();
    await endedUnknown(page);
    await page.waitForTimeout(500);
    await expect(panel).toBeVisible();
    await expect(eyebrow).toHaveText(episode ?? '');
    await page.keyboard.press('Escape');
    await expect(eyebrow).not.toHaveText(episode ?? '');
});

test('TV Up next can be reached again by remote and Back dismisses it first', async ({
    page,
}) => {
    await start(page);
    await syntheticSeries(page, 'https://artwork.invalid/episode.jpg');
    await addSource(page, 'xtream');
    await nav(page, 'Series');
    await page.locator('.poster-card').first().click();
    await page.locator('[data-focus="detail-play"]').click();

    const card = page.locator('[data-focus="player-up-next"]');
    const player = page.locator('.native-player.fullscreen');
    await expect(card).toBeFocused();
    await expect(card.locator('.tv-up-next__placeholder')).toHaveText(
        'S1 · E4'
    );
    const thumb = card.locator('.tv-up-next__thumb');
    await expect(thumb).toHaveCSS('height', '144px');
    await page.addStyleTag({
        content: '.tv-up-next, .tv-up-next__meta { gap: 0 !important; }',
    });
    const metadata = card.locator('.tv-up-next__meta');
    await expect(card.locator('.tv-up-next__ring-fill')).toHaveCSS(
        'transition-duration',
        '0s'
    );
    await expect
        .poll(() =>
            metadata.evaluate((element) => {
                const previous = element.previousElementSibling!;
                return (
                    element.getBoundingClientRect().left -
                    previous.getBoundingClientRect().right
                );
            })
        )
        .toBeGreaterThan(0);
    await expect
        .poll(() =>
            metadata.evaluate((element) => {
                const [first, second] = Array.from(element.children);
                return (
                    second.getBoundingClientRect().top -
                    first.getBoundingClientRect().bottom
                );
            })
        )
        .toBeGreaterThan(0);
    await expect(card.locator('.tv-up-next__ring-fill')).not.toHaveCSS(
        'stroke',
        await card.evaluate(
            (element) => getComputedStyle(element).backgroundColor
        )
    );
    await page.keyboard.press('ArrowDown');
    await expect(card).not.toBeFocused();
    await page.keyboard.press('ArrowUp');
    await expect(card).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(card).toBeHidden();
    await expect(player).toBeVisible();
    await expect(page.locator('[data-focus="player-toggle"]')).toBeFocused();
    await backFromPlayback(page);
    await expect(player).toHaveCount(0);

    await page.locator('[data-focus="detail-play"]').click();
    await expect(card).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.locator('.player-bottom')).toContainText('The crossing');
});

/** Commit the next reset of a viewing position, but hold back its completion. */
async function holdReplaySave(page: Page) {
    await page.evaluate(() => {
        const state = window as unknown as {
            replaySaveHeld?: boolean;
            releaseReplaySave?: () => void;
        };
        const put = IDBObjectStore.prototype.put;
        const assign = Object.getOwnPropertyDescriptor(
            IDBTransaction.prototype,
            'oncomplete'
        )!.set!;
        IDBObjectStore.prototype.put = function (value, key) {
            if (
                key === 'user' &&
                Object.values(value.data.positions).some(
                    (position) => (position as { reset?: boolean }).reset
                )
            ) {
                IDBObjectStore.prototype.put = put;
                Object.defineProperty(this.transaction, 'oncomplete', {
                    configurable: true,
                    set(callback: (event: Event) => void) {
                        assign.call(this, (event: Event) => {
                            state.replaySaveHeld = true;
                            state.releaseReplaySave = () =>
                                callback.call(this, event);
                        });
                    },
                });
            }
            return put.call(this, value, key);
        };
    });
}

async function replaySaveHeld(page: Page) {
    await expect
        .poll(() =>
            page.evaluate(
                () =>
                    !!(
                        window as unknown as {
                            replaySaveHeld?: boolean;
                        }
                    ).replaySaveHeld
            )
        )
        .toBe(true);
}

test('TV Back cancels a pending Watch again', async ({ page }) => {
    await start(page);
    await addSource(page, 'xtream');
    await nav(page, 'Movies');
    await page.locator('.poster-card').first().click();
    await page.locator('[data-focus="detail-play"]').click();
    const player = page.locator('.native-player.fullscreen');
    const video = page.locator('video');
    await expect
        .poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime))
        .toBeGreaterThan(0.1);
    await endedUnknown(page);
    const toggle = page.locator('[data-focus="player-toggle"]');
    await expect(toggle).toContainText('Watch again');
    await holdReplaySave(page);
    await toggle.click();
    await replaySaveHeld(page);

    await page.keyboard.press('Escape');
    await expect(player).toHaveCount(0);
    await page.evaluate(() =>
        (
            window as unknown as { releaseReplaySave: () => void }
        ).releaseReplaySave()
    );
    await page.waitForTimeout(500);
    await expect(player).toHaveCount(0);
});

for (const replay of [false, true])
    test(`TV Up next handles a late episode list with ${replay ? 'Watch again pending' : 'app hide'}`, async ({
        page,
    }) => {
        await start(page);
        await syntheticSeries(page);
        await addSource(page, 'xtream');
        await nav(page, 'Series');
        await page.locator('.poster-card').first().click();
        await chooseTv(page, 'Season', '1');
        await page.locator('.episode').last().click();
        const video = page.locator('video');
        await expect
            .poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime))
            .toBeGreaterThan(0.1);

        // Resume with an empty sequence cache and hold the lookup until playback ends.
        await expect(
            page.locator('[data-focus="player-up-next"]')
        ).toBeVisible();
        await page.keyboard.press('Escape');
        await backFromPlayback(page);
        await expect(page.locator('.native-player.fullscreen')).toHaveCount(0);
        let release!: () => void;
        const gate = new Promise<void>((resolve) => (release = resolve));
        await page.route('**/xtream?**', async (route) => {
            if (
                new URL(route.request().url()).searchParams.get('action') ===
                'get_series_info'
            )
                await gate;
            await route.fallback();
        });
        try {
            await page.reload();
            await cardAction(page, page.locator('.resume-card'));
            await expect
                .poll(() =>
                    video.evaluate((v: HTMLVideoElement) => v.currentTime)
                )
                .toBeGreaterThan(0.1);
            await endedUnknown(page);
            await expect(page.locator('.player-bottom')).toContainText(
                'Finding the next episode'
            );
            if (replay) {
                await holdReplaySave(page);
                await page.locator('[data-focus="player-toggle"]').click();
                await replaySaveHeld(page);
            } else {
                await page.evaluate(() => {
                    Object.defineProperty(document, 'hidden', {
                        configurable: true,
                        value: true,
                    });
                    document.dispatchEvent(new Event('visibilitychange'));
                });
            }
            release();
            await expect(
                page.locator('[data-focus="player-next"]')
            ).toContainText('S2 · E1');
            await expect(page.locator('.player-bottom')).toContainText(
                'The crossing'
            );
            if (replay) {
                await page.evaluate(() =>
                    (
                        window as unknown as { releaseReplaySave?: () => void }
                    ).releaseReplaySave?.()
                );
                await expect(video).toHaveJSProperty('ended', false);
                await expect(page.locator('.player-bottom')).toContainText(
                    'The crossing'
                );
            } else {
                await page.evaluate(() => {
                    Reflect.deleteProperty(document, 'hidden');
                    document.dispatchEvent(new Event('visibilitychange'));
                });
                await expect(page.locator('.player-bottom')).toContainText(
                    'Arrival'
                );
            }
            await expect
                .poll(() =>
                    video.evaluate((v: HTMLVideoElement) => v.currentTime)
                )
                .toBeGreaterThan(0.1);
        } finally {
            release();
        }
    });

test('TV VOD comfort series Start, ended, explicit Next and Home advance across actual supplied seasons', async ({
    page,
}) => {
    await start(page);
    await disableUpNextAndAutoplay(page);
    await syntheticSeries(page);
    await addSource(page, 'xtream');
    await nav(page, 'Series');
    await page.locator('.poster-card').first().click();
    const primary = page.locator('[data-focus="detail-play"]');
    await expect(primary).toContainText('Start · S1 · E1');
    await expect(primary).toBeFocused();
    await primary.click();
    const video = page.locator('video');
    const element = await video.elementHandle();
    await expect
        .poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime))
        .toBeGreaterThan(0.1);
    await expect(page.locator('[data-focus="player-next"]')).toContainText(
        'S1 · E4'
    );
    const firstUrl = await video.getAttribute('src');
    await endedUnknown(page);
    await expect(page.locator('.player-bottom')).toContainText(
        'Episode finished'
    );
    await expect(video).toHaveAttribute('src', firstUrl!);
    await backFromPlayback(page);
    await expect(primary).toContainText('Continue · S1 · E4');
    await nav(page, 'Home');
    await expect(page.locator('.resume-card')).toHaveCount(1);
    await expect(page.locator('.resume-card')).toContainText('The crossing');
    await expect(page.locator('.resume-card')).toContainText('Next episode');
    await cardAction(page, page.locator('.resume-card'), 'Next episode');
    await expect(page.locator('[data-focus="player-next"]')).toContainText(
        'S2 · E1'
    );
    await expect
        .poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime))
        .toBeGreaterThan(0.1);
    await endedUnknown(page);
    await page.locator('[data-focus="player-next"]').click();
    await expect(page.locator('.player-bottom')).toContainText('Arrival');
    await expect(page.locator('[data-focus="player-next"]')).toHaveCount(0);
    expect(
        await element!.evaluate((v) => v === document.querySelector('video'))
    ).toBe(true);
    await expect(video).toHaveCount(1);
    await expect
        .poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime))
        .toBeGreaterThan(0.1);
    await endedUnknown(page);
    await expect(page.locator('.player-bottom')).toContainText(
        'No next episode was supplied'
    );
    await backFromPlayback(page);
    await expect(page.locator('.resume-card')).toHaveCount(0);
    await nav(page, 'Series');
    await page.locator('.poster-card').first().click();
    await expect(primary).toContainText('Caught up');
    await page.screenshot({
        path: test.info().outputPath('synthetic-series-completed.png'),
    });
});

test('TV VOD comfort Home finds the successor of an old unnamed episode when its catalog parent arrives', async ({
    page,
}) => {
    await start(page);
    await syntheticSeries(page);
    await addSource(page, 'xtream');
    await nav(page, 'Series');
    await page.locator('.poster-card').first().click();
    await page.locator('[data-focus="detail-play"]').click();
    await expect
        .poll(() =>
            page
                .locator('video')
                .evaluate((video: HTMLVideoElement) => video.currentTime)
        )
        .toBeGreaterThan(0.1);
    await backFromPlayback(page);
    await editSaved(page, 'historical-complete');
    let held = false;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    await page.route('**/xtream?**', async (route) => {
        if (
            new URL(route.request().url()).searchParams.get('action') ===
            'get_series'
        ) {
            held = true;
            await gate;
        }
        return route.fallback();
    });
    try {
        // Without a stored series list, the reloaded Home waits for its parent.
        await forgetStoredLists(page);
        await page.reload({ waitUntil: 'domcontentloaded' });
        await expect.poll(() => held).toBe(true);
        await expect(page.locator('.resume-card')).toHaveCount(0);
        release();
        await expect(page.locator('.resume-card')).toContainText(
            'The crossing'
        );
        await expect(page.locator('[data-focus="hero-resume"]')).toContainText(
            'Next episode'
        );
    } finally {
        release();
    }
});

test('TV VOD comfort pending sequence lookup is canceled by Back and late results cannot navigate', async ({
    page,
}) => {
    await start(page);
    await syntheticSeries(page);
    await addSource(page, 'xtream');
    await nav(page, 'Series');
    await page.locator('.poster-card').first().click();
    await page.locator('[data-focus="detail-play"]').click();
    await expect
        .poll(() =>
            page
                .locator('video')
                .evaluate((v: HTMLVideoElement) => v.currentTime)
        )
        .toBeGreaterThan(0.1);
    // Direct candidates resolve synchronously; hold the fresh provider detail request instead.
    let held = 0;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
        release = resolve;
    });
    await page.route('**/xtream?**', async (route) => {
        const action = new URL(route.request().url()).searchParams.get(
            'action'
        );
        if (action !== 'get_series_info') return route.fallback();
        const response = await route.fetch();
        held++;
        await gate;
        await route.fulfill({ response });
    });
    // Re-enter playback after clearing the sequence's cache through a reload.
    await backFromPlayback(page);
    await page.reload();
    await expect(page.locator('.resume-card')).toBeVisible();
    await cardAction(page, page.locator('.resume-card'));
    await expect.poll(() => held).toBeGreaterThan(0);
    await backFromPlayback(page);
    release();
    await expect(page.locator('video[src],video source')).toHaveCount(0);
    await expect(page.locator('.detail-hero')).toHaveCount(0);
});

test('TV VOD comfort lazy Ministra Next crosses seasons, resolves on demand and Back cancels held create_link', async ({
    page,
}) => {
    await start(page);
    await disableUpNextAndAutoplay(page);
    await addSource(page, 'stalker', { mac: '00:1a:79:00:00:0b' });
    await nav(page, 'Movies');
    await page.locator('.poster-card').first().click();
    await chooseTv(page, 'Season', '2');
    await page.locator('.episode').last().click();
    await expect
        .poll(() =>
            page
                .locator('video')
                .evaluate((v: HTMLVideoElement) => v.currentTime)
        )
        .toBeGreaterThan(0.1);
    const next = page.locator('[data-focus="player-next"]');
    await expect(next).toContainText('S3 · E1');
    let links = 0;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
        release = resolve;
    });
    await page.route('**/stalker?**', async (route) => {
        const q = new URL(route.request().url()).searchParams;
        if (q.get('action') !== 'create_link') return route.fallback();
        links++;
        const response = await route.fetch();
        await gate;
        await route.fulfill({ response });
    });
    try {
        await endedUnknown(page);
        await expect(next).toBeFocused();
        expect(links).toBe(0);
        await next.click();
        await expect.poll(() => links).toBe(1);
        await page.keyboard.press('Escape');
        await expect(page.locator('.native-player.fullscreen')).toHaveCount(0);
        release();
        await expect(page.locator('video[src],video source')).toHaveCount(0);
        await expect(page.locator('.episode').last()).toBeFocused();
        await page.screenshot({
            path: test
                .info()
                .outputPath('synthetic-ministra-watch-actions.png'),
        });
    } finally {
        release();
    }
});

for (const action of ['app hide', 'seek back'] as const)
    test(`TV autoplay cancels a held resolution on ${action}`, async ({
        page,
    }) => {
        await start(page);
        await addSource(page, 'stalker', { mac: '00:1a:79:00:00:0b' });
        await nav(page, 'Movies');
        await page.locator('.poster-card').first().click();
        await page.locator('[data-focus="detail-play"]').click();
        await expect(page.locator('[data-focus="player-next"]')).toContainText(
            'S1 · E2'
        );
        await expect
            .poll(() =>
                page
                    .locator('video')
                    .evaluate((v: HTMLVideoElement) => v.currentTime)
            )
            .toBeGreaterThan(0.1);
        let requests = 0;
        let release!: () => void;
        const gate = new Promise<void>((resolve) => (release = resolve));
        await page.route('**/stalker?**', async (route) => {
            if (
                new URL(route.request().url()).searchParams.get('action') !==
                'create_link'
            )
                return route.fallback();
            requests++;
            if (requests === 1) await gate;
            await route.fallback();
        });
        try {
            await page
                .locator('video')
                .evaluate(async (v: HTMLVideoElement) => {
                    v.currentTime = v.duration - 0.1;
                    await v.play();
                });
            await expect.poll(() => requests).toBe(1);
            if (action === 'app hide') {
                await page.evaluate(() => {
                    Object.defineProperty(document, 'hidden', {
                        configurable: true,
                        value: true,
                    });
                    document.dispatchEvent(new Event('visibilitychange'));
                });
            } else {
                await page.locator('video').evaluate((v: HTMLVideoElement) => {
                    v.currentTime = 1;
                });
                await expect(page.locator('video')).toHaveJSProperty(
                    'ended',
                    false
                );
            }
            release();
            await expect(
                page.locator('[data-focus="player-next"]')
            ).toBeEnabled();
            await expect(page.locator('.player-bottom')).toContainText(
                'Episode 1'
            );
            if (action === 'app hide') {
                await page.evaluate(() => {
                    Reflect.deleteProperty(document, 'hidden');
                    document.dispatchEvent(new Event('visibilitychange'));
                });
                await expect(page.locator('.player-bottom')).toContainText(
                    'Episode 2'
                );
                expect(requests).toBe(2);
            } else {
                expect(requests).toBe(1);
                await expect(page.locator('video')).toHaveJSProperty(
                    'ended',
                    false
                );
            }
        } finally {
            release();
        }
    });

test('TV VOD comfort failed sequence lookup keeps playback and Retry finds the actual successor', async ({
    page,
}) => {
    await start(page);
    await syntheticSeries(page);
    await addSource(page, 'xtream');
    await nav(page, 'Series');
    await page.locator('.poster-card').first().click();
    await expect(page.locator('[data-focus="detail-play"]')).toContainText(
        'Start'
    );
    await page.locator('[data-focus="detail-play"]').click();
    await expect
        .poll(() =>
            page
                .locator('video')
                .evaluate((v: HTMLVideoElement) => v.currentTime)
        )
        .toBeGreaterThan(0.1);
    await backFromPlayback(page);
    let fail = true;
    await page.route('**/xtream?**', (route) => {
        if (
            fail &&
            new URL(route.request().url()).searchParams.get('action') ===
                'get_series_info'
        )
            return route.abort();
        return route.fallback();
    });
    // A relaunched Home entry has no loaded detail episode list to fall back to.
    await page.reload();
    await expect(page.locator('.resume-card')).toBeVisible();
    await cardAction(page, page.locator('.resume-card'));
    await expect(
        page.getByRole('button', { name: 'Retry next episode', exact: true })
    ).toBeVisible();
    await expect(page.locator('[data-focus="player-next"]')).toHaveCount(0);
    const url = await page.locator('video').getAttribute('src');
    fail = false;
    await page
        .getByRole('button', { name: 'Retry next episode', exact: true })
        .click();
    await expect(page.locator('[data-focus="player-next"]')).toContainText(
        'S1 · E4'
    );
    await expect(page.locator('video')).toHaveAttribute('src', url!);
});

test('TV VOD comfort Next resolution failure preserves the current episode and repeated activation resolves once', async ({
    page,
}) => {
    await start(page);
    await addSource(page, 'stalker', { mac: '00:1a:79:00:00:0b' });
    await nav(page, 'Movies');
    await page.locator('.poster-card').first().click();
    await page.locator('[data-focus="detail-play"]').click();
    await expect
        .poll(() =>
            page
                .locator('video')
                .evaluate((v: HTMLVideoElement) => v.currentTime)
        )
        .toBeGreaterThan(0.1);
    const next = page.locator('[data-focus="player-next"]');
    await expect(next).toContainText('S1 · E2');
    let attempts = 0;
    let fail = true;
    await page.route('**/stalker?**', (route) => {
        const q = new URL(route.request().url()).searchParams;
        if (q.get('action') !== 'create_link') return route.fallback();
        attempts++;
        if (fail) return route.abort();
        return route.fallback();
    });
    await next.evaluate((button: HTMLButtonElement) => {
        button.click();
        button.click();
    });
    await expect(
        page.getByRole('button', { name: 'Retry playback', exact: true })
    ).toBeVisible();
    await expect(page.locator('.player-bottom')).toContainText('Episode 1');
    // A later playing event for the previous episode must not clear the
    // failure to resolve the next requested episode.
    await page
        .locator('video')
        .evaluate((v) => v.dispatchEvent(new Event('playing')));
    await expect(
        page.getByRole('button', { name: 'Retry playback', exact: true })
    ).toBeVisible();
    expect(attempts).toBe(1);
    fail = false;
    await page
        .getByRole('button', { name: 'Retry playback', exact: true })
        .click();
    await expect(page.locator('.player-bottom')).toContainText('Episode 2');
    await expect(next).toContainText('S1 · E3');
    expect(attempts).toBe(2);
    await expect(page.locator('video')).toHaveCount(1);
});

test('TV VOD comfort remote arrows move along the episode rail, reach its options and return focus after marking', async ({
    page,
}) => {
    await start(page);
    await disableUpNextAndAutoplay(page);
    await syntheticSeries(page);
    await addSource(page, 'xtream');
    await page.route('**/xtream?**', (route) => {
        if (
            new URL(route.request().url()).searchParams.get('action') !==
            'get_series_info'
        )
            return route.fallback();
        return route.fulfill({
            json: {
                payload: {
                    info: {},
                    episodes: {
                        '1': Array.from({ length: 9 }, (_, i) => ({
                            id: String(88000 + i * 7),
                            season: 1,
                            episode_num: i + 1,
                            title: `Synthetic chapter ${i + 1}`,
                            container_extension: 'mp4',
                        })),
                    },
                },
            },
        });
    });
    await nav(page, 'Series');
    await page.locator('.poster-card').first().click();
    // Details focus their primary action first; start from there.
    await expect(page.locator('[data-focus="detail-play"]')).toBeFocused();
    await page.locator('.episode').first().focus();
    await page.keyboard.press('ArrowRight');
    await expect(page.locator('.episode').nth(1)).toBeFocused();
    await page.keyboard.press('ArrowLeft');
    await expect(page.locator('.episode').first()).toBeFocused();
    await page.keyboard.press('ArrowDown');
    const options = page.locator('[data-focus="episode-options"]');
    await expect(options).toBeFocused();
    await expect(options).toHaveAttribute(
        'aria-label',
        'Episode options · S1 · E1 · Synthetic chapter 1'
    );
    await page.keyboard.press('Enter');
    await expect(page.getByRole('dialog')).toBeVisible();
    await expect(
        page.getByRole('button', { name: 'Mark watched', exact: true })
    ).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('dialog')).toBeHidden();
    await expect(page.locator('.episode').first()).toContainText('Watched');
    await expect(options).toBeFocused();
    await page.keyboard.press('ArrowUp');
    await expect(page.locator('.episode').first()).toBeFocused();
    await expect(page.locator('video[src],video source')).toHaveCount(0);
    await page.screenshot({
        path: test.info().outputPath('synthetic-episode-actions.png'),
    });
    // Start over is offered for an episode in progress and returns to it.
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Enter');
    const video = page.locator('video');
    await expect
        .poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime))
        .toBeGreaterThan(0.1);
    await page.getByLabel('Playback position').fill('8');
    await expect
        .poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime))
        .toBeGreaterThanOrEqual(8);
    await backFromPlayback(page);
    await expect(page.locator('.episode').nth(1)).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(options).toHaveAttribute(
        'aria-label',
        'Episode options · S1 · E2 · Synthetic chapter 2'
    );
    await page.keyboard.press('Enter');
    await page
        .getByRole('dialog')
        .getByRole('button', { name: 'Start over', exact: true })
        .click();
    await expect(page.locator('[data-focus="player-toggle"]')).toBeFocused();
    await backFromPlayback(page);
    await expect(page.locator('.episode').nth(1)).toBeFocused();
});

for (const replay of [
    'button',
    'remote Play',
    'Samsung Play/Pause',
    'storage retry',
] as const)
    test(`TV VOD comfort ${replay} replay after ended resets only that episode and preserves originating focus`, async ({
        page,
    }) => {
        await start(page);
        await disableUpNextAndAutoplay(page);
        await syntheticSeries(page);
        await addSource(page, 'xtream');
        await nav(page, 'Series');
        await page.locator('.poster-card').first().click();
        await chooseTv(page, 'Season', '1');
        const origin = page.locator('.episode').nth(1);
        await origin.click();
        await expect
            .poll(() =>
                page
                    .locator('video')
                    .evaluate((v: HTMLVideoElement) => v.currentTime)
            )
            .toBeGreaterThan(0.1);
        await endedUnknown(page);
        if (replay === 'storage retry') {
            await page.evaluate(() => {
                const put = IDBObjectStore.prototype.put;
                IDBObjectStore.prototype.put = function (value, key) {
                    const positions = value?.data?.positions as
                        Record<string, { reset?: boolean }> | undefined;
                    if (
                        key === 'user' &&
                        positions &&
                        Object.values(positions).some((p) => p.reset)
                    ) {
                        IDBObjectStore.prototype.put = put;
                        throw new DOMException(
                            'Synthetic quota failure',
                            'QuotaExceededError'
                        );
                    }
                    return put.call(this, value, key);
                };
            });
            await page.locator('[data-focus="player-toggle"]').click();
            await page
                .getByRole('button', {
                    name: /^(Retry viewing status|Retry start over)$/,
                })
                .click();
        } else if (replay === 'button')
            await page.locator('[data-focus="player-toggle"]').click();
        else
            await page.evaluate(
                (keyCode) =>
                    document.dispatchEvent(
                        new KeyboardEvent('keydown', { keyCode, bubbles: true })
                    ),
                replay === 'remote Play' ? 415 : 10252
            );
        await expect
            .poll(() =>
                page
                    .locator('video')
                    .evaluate(
                        (v: HTMLVideoElement) => !v.ended && v.currentTime > 0.1
                    )
            )
            .toBe(true);
        await backFromPlayback(page);
        await expect(origin).toBeFocused();
        // The replayed episode is in progress again.
        await expect(origin).toContainText(/ min (left|watched)/);
    });
