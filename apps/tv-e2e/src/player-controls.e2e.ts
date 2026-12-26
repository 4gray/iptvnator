import { expect, test } from '@playwright/test';
import { addSource, nav, start } from './helpers';
import { playLive } from './live-media';

test('TV player puts both times on the seek bar and drops decorative captions', async ({
    page,
}) => {
    await start(page);
    await addSource(page, 'xtream');
    await nav(page, 'Movies');
    await page.locator('.poster-card').first().click();
    await page.locator('[data-focus="detail-play"]').click();
    const controls = page.locator('.player-controls');
    await expect(page.locator('[data-focus="player-toggle"]')).toBeFocused();
    await expect(controls).not.toContainText('NOW WATCHING');
    await expect(controls).not.toContainText('IPTVNATOR TV');
    await expect(controls.locator('.player-top > span')).toHaveCount(0);
    await expect(controls.locator('.actions > span')).toHaveCount(0);

    const seek = controls.locator('.seek');
    const slider = seek.getByRole('slider', { name: 'Playback position' });
    const times = seek.locator('.seek-time');
    await expect(times).toHaveCount(2);
    await expect(times.first()).toHaveText(/^\d+:\d\d$/);
    await expect(times.last()).toHaveText(/^\d+:\d\d$/);
    const [left, bar, right] = await Promise.all([
        times.first().boundingBox(),
        slider.boundingBox(),
        times.last().boundingBox(),
    ]);
    expect(left!.x + left!.width).toBeLessThanOrEqual(bar!.x);
    expect(bar!.x + bar!.width).toBeLessThanOrEqual(right!.x);
    // One row: the bar's centre falls inside the height of both times.
    const middle = bar!.y + bar!.height / 2;
    for (const box of [left!, right!]) {
        expect(box.y).toBeLessThan(middle);
        expect(box.y + box.height).toBeGreaterThan(middle);
    }
    // The caption stays for screen readers only.
    const caption = await seek.locator('.filter-label').boundingBox();
    expect(caption!.width).toBeLessThanOrEqual(1);
});

test('TV live player marks the stream as live without a decorative caption', async ({
    page,
}) => {
    await start(page);
    await addSource(page, 'xtream');
    await playLive(page);
    const controls = page.locator('.player-controls');
    await expect(controls.locator('.player-live')).toHaveText('LIVE');
    await expect(controls).not.toContainText('LIVE TELEVISION');
    await expect(controls.locator('.player-top > span')).toHaveCount(0);
    await expect(controls.locator('.seek')).toHaveCount(0);
});

test('TV seek bar previews arrow presses and seeks once', async ({ page }) => {
    await start(page);
    await addSource(page, 'xtream');
    await nav(page, 'Movies');
    await page.locator('.poster-card').first().click();
    await page.locator('[data-focus="detail-play"]').click();
    const video = page.locator('.native-player video');
    await expect(page.locator('[data-focus="player-toggle"]')).toBeFocused();
    await expect
        .poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime))
        .toBeGreaterThan(0.1);
    await video.evaluate((v: HTMLVideoElement) => {
        v.pause();
        v.addEventListener('seeking', () => {
            v.dataset['seeks'] = String(Number(v.dataset['seeks'] ?? 0) + 1);
        });
    });

    await page.keyboard.press('ArrowUp');
    const slider = page.getByRole('slider', { name: 'Playback position' });
    await expect(slider).toBeFocused();
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('ArrowRight');
    await expect(page.locator('.seek output')).toBeVisible();
    expect(await video.getAttribute('data-seeks')).toBeNull();
    await page.keyboard.press('Enter');
    await expect(video).toHaveAttribute('data-seeks', '1');
    await expect(page.locator('.seek output')).toHaveCount(0);

    // Rewind joins a pending preview instead of being overridden by it.
    const before = Number(await slider.inputValue());
    await page.keyboard.press('ArrowRight');
    await slider.evaluate((element) => {
        const event = new KeyboardEvent('keydown', {
            bubbles: true,
            cancelable: true,
        });
        Object.defineProperty(event, 'keyCode', { value: 412 });
        element.dispatchEvent(event);
    });
    await expect(video).toHaveAttribute('data-seeks', '2');
    expect(
        await video.evaluate((v: HTMLVideoElement) => v.currentTime)
    ).toBeLessThan(before + 1);

    // Leaving the slider seeks at once.
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowDown');
    await expect(page.locator('[data-focus="player-toggle"]')).toBeFocused();
    await expect(video).toHaveAttribute('data-seeks', '3');
    await page.waitForTimeout(900);
    await expect(video).toHaveAttribute('data-seeks', '3');
});

test('TV audio button follows tracks announced during playback', async ({
    page,
}) => {
    await page.addInitScript(() => {
        // Desktop Chromium has no audioTracks.
        const tracks = Object.assign(new EventTarget(), {
            length: 1,
            0: { language: 'eng', label: '', enabled: true },
        });
        Object.defineProperty(HTMLMediaElement.prototype, 'audioTracks', {
            configurable: true,
            get: () => tracks,
        });
        window.localStorage.setItem('iptvnator-tv-audio-language', 'de');
    });
    await start(page);
    await addSource(page, 'xtream');
    await nav(page, 'Movies');
    await page.locator('.poster-card').first().click();
    await page.locator('[data-focus="detail-play"]').click();
    await expect(page.locator('[data-focus="player-toggle"]')).toBeFocused();
    const audio = page.locator('[data-focus="player-audio"]');
    await expect(audio).toHaveCount(0);
    await page.locator('.native-player video').evaluate((video) => {
        const { audioTracks } = video as unknown as {
            audioTracks: EventTarget & Record<string | number, unknown>;
        };
        audioTracks[1] = { language: 'deu', label: '', enabled: false };
        audioTracks['length'] = 2;
        audioTracks.dispatchEvent(new Event('addtrack'));
    });
    await expect(audio).toHaveAccessibleName('Audio · Deutsch');
});
