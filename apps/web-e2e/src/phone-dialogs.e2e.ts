import { expect, test } from '@playwright/test';

/**
 * A form, list or picker dialog (`dialogSize('md' | 'lg')`) opens full screen
 * below the phone width, with its actions on the bottom edge; from the
 * tablet width up it stays a centred window.
 */
async function openAddSource(page: import('@playwright/test').Page) {
    await page.goto('/workspace/dashboard');
    await page.locator('.playlist-switcher-trigger').click();
    await page.locator('[data-test-id="playlist-switcher-add"]').click();
    const dialog = page.getByRole('dialog', { name: 'Add source' });
    await expect(dialog).toBeVisible();
    return dialog;
}

test('@mobile a form dialog fills a phone screen', async ({
    page,
}, testInfo) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const dialog = await openAddSource(page);

    await expect
        .poll(async () => dialog.boundingBox())
        .toEqual({ x: 0, y: 0, width: 390, height: 844 });
    // Polled: the dialog scales in, and its footer settles with it.
    const primary = dialog.locator('.app-dialog__footer button').last();
    const bottom = async () => {
        const box = await primary.boundingBox();
        return box ? box.y + box.height : 0;
    };
    await expect.poll(bottom).toBeGreaterThan(844 - 40);
    expect(await bottom()).toBeLessThanOrEqual(844);
    await page.screenshot({ path: testInfo.outputPath('add-source.png') });

    // The header close stays on screen and dismisses it.
    await dialog.getByRole('button', { name: 'Close dialog' }).click();
    await expect(dialog).toBeHidden();
});

test('a form dialog stays a centred window on a tablet', async ({ page }) => {
    await page.setViewportSize({ width: 820, height: 1180 });
    const dialog = await openAddSource(page);

    const box = await dialog.boundingBox();
    expect(box!.x).toBeGreaterThan(16);
    expect(box!.y).toBeGreaterThan(16);
    expect(box!.width).toBeLessThan(820 - 32);
});
