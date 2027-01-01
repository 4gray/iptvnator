import { expect, test } from '@playwright/test';
import { addSource, nav, start } from './helpers';
import { playLive } from './live-media';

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
    // Opening focuses the playing channel on the next frame; let it land first.
    await expect(drawer.locator(':focus')).toHaveCount(1);
    await close.focus();
    await expect(close).toBeFocused();
    await page.keyboard.press('Space');
    await expect(drawer).toBeHidden();
    await expect(video).toHaveJSProperty('paused', false);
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
    // Right scrubs 10 seconds, like the +10 button; quick presses add up on
    // the bar and the video seeks once, after they stop.
    await page.keyboard.press('ArrowRight');
    await expect(slider).toHaveValue('10');
    await page.keyboard.press('ArrowRight');
    await expect(slider).toHaveValue('20');
    expect(
        await video.evaluate((element: HTMLVideoElement) => element.currentTime)
    ).toBeLessThan(1);
    await expect
        .poll(() =>
            video.evaluate((element: HTMLVideoElement) => element.currentTime)
        )
        .toBeGreaterThanOrEqual(19.9);

    // From Play/Pause the arrows seek directly and focus stays put.
    const toggle = player.locator('[data-focus="player-toggle"]');
    const time = () =>
        video.evaluate((element: HTMLVideoElement) => element.currentTime);
    await toggle.focus();
    await page.keyboard.press('ArrowLeft');
    await expect.poll(time).toBeLessThan(15);
    await page.keyboard.press('ArrowRight');
    await expect.poll(time).toBeGreaterThanOrEqual(19.5);
    await expect(toggle).toBeFocused();

    // With the controls dormant, one OK pauses and brings them back.
    await page.keyboard.press('Space');
    await expect(video).toHaveJSProperty('paused', false);
    const controls = player.locator('.player-controls');
    await expect(controls).toHaveClass(/dormant/, { timeout: 8000 });
    await page.keyboard.press('Enter');
    await expect(video).toHaveJSProperty('paused', true);
    await expect(controls).not.toHaveClass(/dormant/);
    await page.keyboard.press('Space');
    await expect(video).toHaveJSProperty('paused', false);
});
