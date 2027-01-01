import { expect, test } from '@playwright/test';
import { fillTvField, addSource, backend, nav, start, xtream } from './helpers';
import { enableMarketingTmdb } from './marketing-tmdb';

test('Stalker relative screenshots render as 2:3 posters and scrolling appends provider pages', async ({
    page,
}) => {
    await start(page);
    const failedPosters: number[] = [];
    page.on('response', (response) => {
        if (
            response.url().includes('/assets/marketing/poster/') &&
            !response.ok() &&
            response.status() !== 304
        )
            failedPosters.push(response.status());
    });
    await page.route(`${backend}/stalker?**`, async (route) => {
        const response = await route.fetch();
        const data = await response.json();
        function relative(value: unknown) {
            if (!value || typeof value !== 'object') return;
            const item = value as Record<string, unknown>;
            if (
                typeof item.screenshot_uri === 'string' &&
                item.screenshot_uri.includes('/assets/marketing/poster/')
            ) {
                item.cover = '';
                item.screenshot_uri = new URL(item.screenshot_uri).pathname;
            }
            Object.values(item).forEach(relative);
        }
        relative(data);
        await route.fulfill({ response, json: data });
    });
    await addSource(page, 'stalker', { mac: '00:1A:79:00:00:07' });
    await nav(page, 'Movies');
    await expect
        .poll(() =>
            page
                .locator('.poster-art img')
                .first()
                .evaluate((e: HTMLImageElement) => e.naturalWidth)
        )
        .toBeGreaterThan(0);
    for (const width of [1920, 1280, 960]) {
        await page.setViewportSize({ width, height: 1080 });
        const ratio = await page
            .locator('.poster-art')
            .first()
            .evaluate((e) => e.clientHeight / e.clientWidth);
        expect(ratio).toBeCloseTo(1.5, 1);
    }
    // The full marketing catalog spans four provider pages.
    await expect
        .poll(async () => {
            await page.locator('main').evaluate((e) => {
                e.scrollTop = e.scrollHeight;
            });
            return page
                .locator('.virtual-collection')
                .getAttribute('data-loaded');
        })
        .toBe('53');
    await page.locator('main').evaluate((e) => {
        e.scrollTop = e.scrollHeight;
    });
    const last = page.locator('[data-virtual-index="52"] img');
    await expect(last).toBeInViewport();
    await expect
        .poll(() => last.evaluate((img: HTMLImageElement) => img.naturalWidth))
        .toBeGreaterThan(0);
    expect(failedPosters).toEqual([]);
    await expect(page.locator('.pager')).toHaveCount(0);
});

test('marketing Stalker series resolve by title against local metadata', async ({
    page,
}) => {
    await start(page);
    await addSource(page, 'stalker', { mac: '00:1A:79:00:00:07' });
    await enableMarketingTmdb(page);
    await nav(page, 'Series');
    await expect(page.locator('.poster-card img')).toHaveCount(12);
    await page.locator('.poster-card').first().click();
    await expect(page.locator('.detail-hero h1')).toHaveText(
        'Skyline Sentinels'
    );
    await expect(
        page.getByRole('region', { name: 'TMDB credits' }).getByRole('button')
    ).toHaveCount(5);
    await expect(page.locator('.episode')).toHaveCount(6);
    await expect(page.locator('.episode strong').first()).toHaveText(
        'The Dawn Shift'
    );
    await expect(page.locator('.episode-still').first()).toBeVisible();
});

test('marketing M3U fills the live rail and the full channel list', async ({
    page,
}) => {
    await start(page);
    await addSource(page, 'm3u', { url: `${xtream}/demo/channels.m3u8` });
    await nav(page, 'Home');
    const logos = page.locator('.home-rows .channel-card img');
    await expect(logos).toHaveCount(12);
    await expect
        .poll(() =>
            logos.first().evaluate((img: HTMLImageElement) => img.naturalWidth)
        )
        .toBeGreaterThan(0);
    await nav(page, 'TV');
    await expect(page.locator('.channels .virtual-collection')).toHaveAttribute(
        'data-loaded',
        '40'
    );
    await page.locator('.channels').evaluate((node) => {
        node.scrollTop = node.scrollHeight;
    });
    await expect(page.locator('.channels .virtual-collection')).toHaveAttribute(
        'data-loaded',
        '72'
    );
});

test('M3U live scroll loads beyond forty channels without starting playback', async ({
    page,
}) => {
    await start(page);
    await page.route(`${backend}/parse?**`, (route) =>
        route.fulfill({
            json: {
                playlist: {
                    items: Array.from({ length: 180 }, (_, n) => ({
                        name: `Channel ${n}`,
                        url: `http://localhost:3421/live/${n}.m3u8`,
                        group: { title: 'All' },
                    })),
                },
            },
        })
    );
    await addSource(page, 'm3u');
    await nav(page, 'TV');
    await expect(page.locator('.channels .virtual-collection')).toHaveAttribute(
        'data-loaded',
        '40'
    );
    await page.locator('.channels').evaluate((e) => {
        e.scrollTop = e.scrollHeight;
    });
    await expect(page.locator('.channels .virtual-collection')).toHaveAttribute(
        'data-loaded',
        '80'
    );
    expect(await page.locator('.channel').count()).toBeLessThanOrEqual(20);
    expect(
        await page
            .locator('video')
            .evaluate((e: HTMLVideoElement) => !!e.currentSrc)
    ).toBe(false);
});

test('Stalker append errors keep loaded titles and offer a retry', async ({
    page,
}) => {
    await start(page);
    await addSource(page, 'stalker', { mac: '00:1A:79:00:00:01' });
    let fail = true;
    await page.route(`${backend}/stalker?**`, async (route) => {
        const url = new URL(route.request().url());
        if (
            url.searchParams.get('action') === 'get_ordered_list' &&
            url.searchParams.get('p') === '2' &&
            fail
        ) {
            fail = false;
            await route.abort();
        } else await route.continue();
    });
    await nav(page, 'Movies');
    await page.locator('main').evaluate((e) => {
        e.scrollTop = e.scrollHeight;
    });
    await expect(
        page.getByRole('button', { name: 'Retry loading' })
    ).toBeVisible();
    const before = Number(
        await page.locator('.virtual-collection').getAttribute('data-loaded')
    );
    expect(before).toBeGreaterThan(0);
    await page.getByRole('button', { name: 'Retry loading' }).click();
    await expect
        .poll(async () =>
            Number(
                await page
                    .locator('.virtual-collection')
                    .getAttribute('data-loaded')
            )
        )
        .toBeGreaterThan(before);
});

test('remote arrows continue through a loaded boundary without paging controls', async ({
    page,
}) => {
    await start(page);
    await addSource(page, 'xtream', { username: 'large', password: 'large' });
    await nav(page, 'Movies');
    await page.locator('[data-virtual-index="39"]').focus();
    await page.keyboard.press('ArrowDown');
    await expect
        .poll(async () =>
            Number(
                await page
                    .locator('.virtual-collection')
                    .getAttribute('data-loaded')
            )
        )
        .toBeGreaterThanOrEqual(80);
    await expect
        .poll(() =>
            page.evaluate(() =>
                Number(
                    (document.activeElement as HTMLElement).dataset.virtualIndex
                )
            )
        )
        .toBeGreaterThanOrEqual(40);
    expect(await page.locator('.poster-card').count()).toBeLessThanOrEqual(60);
});

test('a query change cancels an in-flight append and its late result cannot repopulate the list', async ({
    page,
}) => {
    await start(page);
    await addSource(page, 'xtream', { username: 'large', password: 'large' });
    await nav(page, 'Movies');
    let release!: () => void;
    let started!: () => void;
    const held = new Promise<void>((r) => {
        release = r;
    });
    const pending = new Promise<void>((r) => {
        started = r;
    });
    let once = true;
    await page.route(`${backend}/xtream?**`, async (route) => {
        const url = new URL(route.request().url());
        if (url.searchParams.get('action') === 'get_vod_categories' && once) {
            once = false;
            const response = await route.fetch();
            started();
            await held;
            await route.fulfill({ response }).catch(() => undefined);
        } else await route.continue();
    });
    try {
        await page.locator('main').evaluate((e) => {
            e.scrollTop = e.scrollHeight;
        });
        await pending;
        const search = page.getByLabel('Search this source');
        await fillTvField(search, 'no-title');
        await expect(search).toBeFocused();
        await page.keyboard.type('-with-this-exact-phrase');
        await expect(search).toHaveValue('no-title-with-this-exact-phrase');
        // The newer query must finish before the abandoned reply arrives.
        await expect(
            page.getByText('No titles in this category', { exact: false })
        ).toBeVisible();
        await expect(page.locator('.poster-card')).toHaveCount(0);
        release();
        await expect(page.locator('.poster-card')).toHaveCount(0);
    } finally {
        release();
    }
});

test('leaving Series while a category response is held keeps Movies and search interactive', async ({
    page,
}) => {
    await start(page);
    await addSource(page, 'xtream', { username: 'large', password: 'large' });
    await nav(page, 'Movies');
    let release!: () => void;
    let received = false;
    const held = new Promise<void>((resolve) => {
        release = resolve;
    });
    await page.route(`${backend}/xtream?**`, async (route) => {
        if (
            new URL(route.request().url()).searchParams.get('action') !==
            'get_series_categories'
        )
            return route.continue();
        const response = await route.fetch();
        received = true;
        await held;
        await route.fulfill({ response }).catch(() => undefined);
    });
    try {
        await page
            .getByRole('navigation')
            .getByRole('button', { name: 'Series', exact: true })
            .click();
        await expect.poll(() => received).toBe(true);
        await nav(page, 'Movies');
        await expect(page.locator('.poster-card')).toHaveCount(40);
        const search = page.getByLabel('Search this source');
        await fillTvField(search, 'not-a-real-title');
        await page.keyboard.type('-more');
        await expect(search).toHaveValue('not-a-real-title-more');
        await expect(
            page.getByText('No titles in this category', { exact: false })
        ).toBeVisible();
        release();
        await expect(search).toHaveValue('not-a-real-title-more');
        await expect(page.locator('.poster-card')).toHaveCount(0);
    } finally {
        release();
    }
});
