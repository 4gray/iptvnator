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

test('Live playlist search keeps Escape during composition and returns on the next Back', async ({
    page,
}, info) => {
    await start(page);
    await addSource(page, 'xtream');
    await playLive(page);
    await page.getByRole('button', { name: 'Go to playlist' }).click();
    await expect(page.locator('.channel').first()).toBeFocused();
    const search = page.getByRole('searchbox', { name: 'Search channels' });
    await search.click();
    await expect(search).toBeEditable();
    await page.screenshot({ path: info.outputPath('live-search.png') });
    await search.dispatchEvent('compositionstart');
    await page.keyboard.press('Escape');
    await expect(search).toBeFocused();
    await expect(page.locator('.native-player.preview')).toBeVisible();
    await search.dispatchEvent('compositionend');
    await page.keyboard.press('Escape');
    await expect(page.locator('.native-player.fullscreen')).toBeVisible();
});

test('Left in a format menu cannot open the channel drawer behind it when playback controls go idle', async ({
    page,
}) => {
    await start(page);
    await addSource(page, 'xtream');
    await playLive(page);
    await page.getByRole('button', { name: 'Stream format' }).click();
    const dialog = page.getByRole('dialog', { name: 'Stream format' });
    await expect(dialog).toBeVisible();
    await expect(
        page.locator('.player-controls[data-controls-idle]')
    ).toBeAttached({
        timeout: 10000,
    });
    await page.keyboard.press('ArrowLeft');
    await expect(dialog).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(
        page.getByRole('dialog', { name: 'Channel browser' })
    ).toHaveCount(0);
    await expect(
        page.locator('[data-focus="player-live-format"]')
    ).toBeFocused();
});

test('Live drawer Tab visits channel search between categories and results', async ({
    page,
}) => {
    await start(page);
    await addSource(page, 'xtream');
    await playLive(page);
    await page.getByRole('button', { name: 'Channels', exact: true }).click();
    const drawer = page.getByRole('dialog', { name: 'Channel browser' });
    const first = drawer.locator('.channel').first();
    const search = drawer.getByRole('searchbox', { name: 'Search channels' });
    await expect(first).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(search).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(
        drawer.getByRole('button', { name: 'Back to categories' })
    ).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(search).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(first).toBeFocused();
});
