import { expect, test } from '@playwright/test';
import { addSource, backFromPlayback, start } from './helpers';
import { playLive } from './live-media';

for (const keyCode of [461, 10009]) {
    test(`legacy document Back ${keyCode} closes Stream format before leaving fullscreen`, async ({
        page,
    }) => {
        await start(page);
        await addSource(page, 'xtream');
        const video = await playLive(page);
        const loads = await video.getAttribute('data-loads');
        if (loads === null) throw Error('Missing synthetic decoder load count');
        await page.getByRole('button', { name: 'Stream format' }).click();
        const format = page.getByRole('dialog', { name: 'Stream format' });
        await expect(format).toBeVisible();
        const press = (repeat = false) =>
            page.evaluate(
                ({ keyCode, repeat }) => {
                    document.dispatchEvent(
                        new KeyboardEvent('keydown', {
                            key: 'Unidentified',
                            keyCode,
                            repeat,
                            bubbles: true,
                            cancelable: true,
                        })
                    );
                },
                { keyCode, repeat }
            );
        await press(true);
        await expect(format).toBeVisible();
        await press();
        await expect(format).toBeHidden();
        await expect(page.locator('.native-player.fullscreen')).toBeVisible();
        await press(true);
        await expect(page.locator('.native-player.fullscreen')).toBeVisible();
        await expect(video).toHaveAttribute('data-loads', loads);
        await backFromPlayback(page, () => press());
        await expect(page.locator('.native-player.preview')).toBeVisible();
        await expect(video).toHaveAttribute('data-loads', loads);
    });
}
