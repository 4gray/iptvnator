import { expect, test } from '@playwright/test';
import { addSource, backend, nav, start } from './helpers';
import { playLive } from './live-media';
import { holdAnimationFrames } from './focus-frames';

test('Space pauses fullscreen while remote OK and preview buttons keep their actions', async ({
    page,
}) => {
    await start(page);
    await addSource(page, 'xtream');
    const video = await playLive(page);
    const back = page.locator('[data-focus="player-back"]');
    await back.focus();
    await page.keyboard.press('Space');
    await expect(video).toHaveJSProperty('paused', true);
    await expect(page.locator('.native-player.fullscreen')).toBeVisible();

    const toggle = page.locator('[data-focus="player-toggle"]');
    await toggle.focus();
    await page.keyboard.press('Enter');
    await expect(video).toHaveJSProperty('paused', false);
    await page.keyboard.press('Escape');
    await expect(page.locator('.native-player.preview')).toBeVisible();
    await expect(page.locator('[data-focus="live-fullscreen"]')).toBeFocused();
    await page.keyboard.press('Space');
    await expect(page.locator('.native-player.fullscreen')).toBeVisible();
    await expect(video).toHaveJSProperty('paused', false);
});

test('a channel dialog button owns Space without pausing the stream', async ({
    page,
}) => {
    await start(page);
    await addSource(page, 'xtream');
    const video = await playLive(page);
    await page.locator('[data-focus="player-channels"]').click();
    const drawer = page.getByRole('dialog', { name: 'Channel browser' });
    const close = drawer.locator('[data-focus="channels-close"]');
    await close.focus();
    await expect(close).toBeFocused();
    await page.keyboard.press('Space');
    await expect(drawer).toBeHidden();
    await expect(video).toHaveJSProperty('paused', false);
});

test('a pending channel-browser opening preserves a later Close selection before Space', async ({
    page,
}) => {
    await start(page);
    await addSource(page, 'xtream');
    const video = await playLive(page);
    const release = await holdAnimationFrames(page);
    try {
        await page
            .locator('[data-focus="player-channels"]')
            .evaluate((button) => (button as HTMLButtonElement).click());
        const drawer = page.getByRole('dialog', { name: 'Channel browser' });
        const close = drawer.locator('[data-focus="channels-close"]');
        await expect(drawer).toBeVisible();
        await close.focus();
        await release();
        await page.evaluate(async () => {
            for (let frame = 0; frame < 3; frame++)
                await new Promise<void>((resolve) =>
                    requestAnimationFrame(() => resolve())
                );
        });
        await expect(close).toBeFocused();
        await page.keyboard.press('Space');
        await expect(drawer).toBeHidden();
        await expect(video).toHaveJSProperty('paused', false);
    } finally {
        await release();
    }
});

test('a delayed channel list preserves a dialog button while its native Space activation is held', async ({
    page,
}) => {
    await start(page);
    await addSource(page, 'xtream');
    const video = await playLive(page);
    await page.locator('[data-focus="player-channels"]').click();
    const drawer = page.getByRole('dialog', { name: 'Channel browser' });
    await drawer.getByRole('button', { name: 'Back to categories' }).click();
    let waiting = false;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
        release = resolve;
    });
    await page.route(`${backend}/xtream?**`, async (route) => {
        if (
            new URL(route.request().url()).searchParams.get('action') !==
            'get_live_categories'
        )
            return route.fallback();
        waiting = true;
        await gate;
        await route.fallback();
    });
    try {
        await drawer.locator('.live-category').nth(1).click();
        await expect.poll(() => waiting).toBe(true);
        const close = drawer.locator('[data-focus="channels-close"]');
        await close.focus();
        await page.keyboard.down('Space');
        release();
        await expect(drawer.locator('.channel').first()).toBeVisible();
        await page.evaluate(async () => {
            for (let frame = 0; frame < 3; frame++)
                await new Promise<void>((resolve) =>
                    requestAnimationFrame(() => resolve())
                );
        });
        await expect(close).toBeFocused();
        await page.keyboard.up('Space');
        await expect(drawer).toBeHidden();
        await expect(video).toHaveJSProperty('paused', false);
    } finally {
        release();
        await page.keyboard.up('Space');
    }
});

test('picture clicks and Space after seeking toggle playback without activating the controls', async ({
    page,
}) => {
    await start(page);
    await addSource(page, 'xtream');
    await nav(page, 'Movies');
    await page.locator('.poster-card').first().click();
    await page.locator('[data-focus="detail-play"]').click();
    const player = page.locator('.native-player.fullscreen');
    const video = player.locator('video');
    await expect
        .poll(() =>
            video.evaluate((element: HTMLVideoElement) => element.currentTime)
        )
        .toBeGreaterThan(0.1);

    await player.getByRole('heading').click();
    await expect(video).toHaveJSProperty('paused', false);
    await page.mouse.click(960, 540);
    await expect(video).toHaveJSProperty('paused', true);

    const slider = player.getByRole('slider', { name: 'Playback position' });
    await slider.click({ position: { x: 30, y: 5 } });
    await expect(slider).toBeFocused();
    await expect(video).toHaveJSProperty('paused', true);
    await page.keyboard.press('Home');
    await expect(slider).toHaveValue('0');
    await page.keyboard.press('ArrowRight');
    await expect(slider).toHaveValue('1');
    await page.keyboard.press('Space');
    await expect(video).toHaveJSProperty('paused', false);
});
