import { expect, test } from '@playwright/test';
import { start, addSource, nav } from './helpers';

test('player exposes actual available native tracks, permits remote selection and returns focus', async ({
    page,
}, testInfo) => {
    // Chromium headless lacks the C9 native audioTrackList API. Simulate only
    // that API with two synthetic tracks; subtitles use real browser TextTrackList.
    await page.addInitScript(() => {
        const byVideo = new WeakMap<
            HTMLMediaElement,
            Array<{ label: string; language: string; enabled: boolean }>
        >();
        Object.defineProperty(HTMLMediaElement.prototype, 'audioTracks', {
            configurable: true,
            get() {
                if (!byVideo.has(this))
                    byVideo.set(this, [
                        { label: 'English', language: 'en', enabled: true },
                        { label: 'French', language: 'fr', enabled: false },
                    ]);
                return byVideo.get(this);
            },
        });
        const registered = new WeakSet<HTMLMediaElement>();
        document.addEventListener(
            'loadedmetadata',
            (event) => {
                const element = event.target;
                if (
                    !(element instanceof HTMLMediaElement) ||
                    registered.has(element)
                )
                    return;
                registered.add(element);
                element.addTextTrack('subtitles', 'English', 'en');
                element.addTextTrack('captions', 'French', 'fr');
            },
            true
        );
    });
    await start(page);
    await addSource(page, 'xtream');
    await nav(page, 'Movies');
    await page.locator('.poster-card').first().click();
    await page.getByRole('button', { name: 'Watch now' }).click();
    const video = page.locator('video');
    await expect
        .poll(() => video.evaluate((v: HTMLVideoElement) => v.readyState))
        .toBeGreaterThan(0);
    const opener = page.getByRole('button', {
        name: 'Audio & subtitles',
        exact: true,
    });
    await expect(opener).toBeVisible();
    await opener.focus();
    await page.keyboard.press('Enter');
    const dialog = page.getByRole('dialog', { name: 'Audio & subtitles' });
    const audio = dialog.getByRole('region', { name: 'Audio', exact: true });
    const captions = dialog.getByRole('region', {
        name: 'Subtitles',
        exact: true,
    });
    await audio.getByRole('button', { name: 'French · fr' }).focus();
    await page.keyboard.press('Enter');
    await expect(
        audio.getByRole('button', { name: 'French · fr' })
    ).toHaveAttribute('aria-pressed', 'true');
    await captions.getByRole('button', { name: 'French · fr' }).click();
    await expect(
        captions.getByRole('button', { name: 'French · fr' })
    ).toHaveAttribute('aria-pressed', 'true');
    await expect
        .poll(() =>
            video.evaluate((v: HTMLVideoElement) => v.textTracks[1].mode)
        )
        .toBe('showing');
    await page.screenshot({ path: testInfo.outputPath('audio-subtitles.png') });
    await captions.getByRole('button', { name: 'Off' }).click();
    await expect
        .poll(() =>
            video.evaluate((v: HTMLVideoElement) => v.textTracks[1].mode)
        )
        .toBe('disabled');
    // A long native track list must remain navigable on a small TV.
    await page.setViewportSize({ width: 1280, height: 720 });
    await video.evaluate((v: HTMLVideoElement) => {
        for (let i = 0; i < 16; ++i)
            v.addTextTrack('subtitles', 'Synthetic' + i + 'X'.repeat(64), 'en');
    });
    const tracks = captions.getByRole('button');
    await expect(tracks).toHaveCount(19);
    await tracks.first().focus();
    for (let i = 1; i < 19; ++i) await page.keyboard.press('ArrowDown');
    await expect(tracks.last()).toBeFocused();
    await expect(tracks.last()).toBeInViewport({ ratio: 0.99 });
    await expect(
        dialog.getByRole('button', { name: 'Close' })
    ).toBeInViewport();
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(opener).toBeFocused();
});
