import { expect, test } from '@playwright/test';
import {
    addSource,
    backFromPlayback,
    backend,
    nav,
    start,
    xtream,
} from './helpers';

test('one pointer click opens one detail; late metadata cannot move Watch now during a click', async ({
    page,
}) => {
    await start(page);
    await addSource(page, 'xtream');
    await nav(page, 'Movies');
    let release!: () => void;
    const delayed = new Promise<void>((resolve) => (release = resolve));
    let requests = 0;
    await page.route(`${backend}/xtream?**`, async (route) => {
        const action = new URL(route.request().url()).searchParams.get(
            'action'
        );
        if (action !== 'get_vod_info') return route.fallback();
        requests++;
        await delayed;
        const response = await route.fetch();
        const body = await response.json();
        body.payload.info.plot = 'Delayed details '.repeat(50);
        body.payload.info.backdrop_path = [`${xtream}/fixture-backdrop.svg`];
        await route.fulfill({ response, json: body });
    });
    await page.route(`${xtream}/fixture-backdrop.svg`, (route) =>
        route.fulfill({
            contentType: 'image/svg+xml',
            body: '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="450"><rect width="800" height="450" fill="#345"/></svg>',
        })
    );
    try {
        const card = page.locator('.poster-card').first();
        // Double activation before the route can commit must not add a second Back entry.
        await card.evaluate((element: HTMLElement) => {
            element.click();
            element.click();
        });
        await expect(page.locator('.detail-hero')).toHaveCount(1);
        await expect.poll(() => requests).toBe(1);
        const play = page.locator('[data-focus="detail-play"]');
        const bounds = await play.boundingBox();
        if (!bounds) throw new Error('Missing Watch now button');
        const x = bounds.x + bounds.width / 2,
            y = bounds.y + bounds.height / 2;
        await page.mouse.move(x, y);
        await page.mouse.down();
        release();
        await expect(page.locator('.page-backdrop')).toHaveClass(/has-art/);
        const late = await play.boundingBox();
        expect(late && Math.abs(late.x - bounds.x)).toBeLessThan(2);
        expect(late && Math.abs(late.y - bounds.y)).toBeLessThan(2);
        await page.locator('video').evaluate((video: HTMLVideoElement) => {
            video.muted = true;
            const actual = video.play.bind(video);
            video.play = () => {
                video.dataset.playVisible = String(!video.closest('[hidden]'));
                return actual();
            };
        });
        await page.mouse.up();
        await expect(
            page.locator('.native-player.fullscreen:not([hidden])')
        ).toHaveCount(1);
        await expect(page.locator('video')).toHaveAttribute(
            'data-play-visible',
            'true'
        );
        await expect
            .poll(() =>
                page
                    .locator('video')
                    .evaluate((video: HTMLVideoElement) => video.currentTime)
            )
            .toBeGreaterThan(0.1);
        await backFromPlayback(page);
        await expect(page.locator('.detail-hero')).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(page.locator('.poster-card').first()).toBeVisible();
        await expect(page.locator('.detail-hero')).toHaveCount(0);
        await expect(page.getByRole('dialog')).toHaveCount(0);
    } finally {
        release();
    }
});

test('pointer hover over a partially scrolled Home rail does not move its target', async ({
    page,
}) => {
    await start(page);
    await addSource(page, 'xtream', {
        username: 'marketing',
        password: 'marketing',
    });
    await nav(page, 'Home');
    const rows = page.locator('.home-rows');
    const card = rows.locator('section').nth(1).locator('.poster-card').first();
    await card.scrollIntoViewIfNeeded();
    await rows.evaluate((root) => {
        root.scrollTop = Math.max(0, root.scrollTop - 25);
    });
    const before = await rows.evaluate((root) => root.scrollTop);
    const title = await card.locator('strong').innerText();
    const box = await card.boundingBox();
    if (!box) throw new Error('Missing card');
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await expect(card).toBeFocused();
    expect(await rows.evaluate((root) => root.scrollTop)).toBe(before);
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await expect(page.locator('.detail-hero h1')).toHaveText(title);
});
