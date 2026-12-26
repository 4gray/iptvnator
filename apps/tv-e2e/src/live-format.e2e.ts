import { expect, test } from '@playwright/test';
import { addSource, start } from './helpers';
import { playLive } from './live-media';

test('switches only between advertised live stream formats without changing channel', async ({
    page,
}) => {
    await start(page);
    await addSource(page, 'xtream');
    const video = await playLive(page);
    const opener = page.getByRole('button', { name: 'Stream format' });
    const selectedUrl = () =>
        video.evaluate(
            (el: HTMLVideoElement) =>
                new URL(el.currentSrc).searchParams.get('channel') ?? ''
        );
    await expect(opener).toBeVisible();
    const original = await selectedUrl();
    expect(original).toMatch(/\.m3u8$/);
    await opener.click();
    const dialog = page.getByRole('dialog', { name: 'Stream format' });
    await expect(
        dialog.getByRole('button', { name: 'HLS', exact: true })
    ).toHaveAttribute('aria-pressed', 'true');
    await dialog.getByRole('button', { name: 'MPEG-TS', exact: true }).click();
    await expect.poll(selectedUrl).toBe(original.replace(/\.m3u8$/, '.ts'));
    await expect
        .poll(() => video.evaluate((el: HTMLVideoElement) => el.currentTime))
        .toBeGreaterThan(0.1);
    await expect(opener).toHaveText('Format: MPEG-TS');
    await opener.click();
    await dialog.getByRole('button', { name: 'HLS', exact: true }).click();
    await expect.poll(selectedUrl).toBe(original);
});
