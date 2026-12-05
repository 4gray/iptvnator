import { expect, test } from '@playwright/test';
import { addSource, nav, start } from './helpers';

const sourceName =
    'Example regional source with local news, sports, international channels and on-demand programmes';

for (const viewport of [
    { width: 1280, height: 720 },
    { width: 1920, height: 1080 },
]) {
    for (const control of [sourceName, 'Edit', 'Remove']) {
        test(`one ArrowUp from "${control}" in the first source row focuses phone setup at ${viewport.width}px`, async ({
            page,
        }) => {
            await page.setViewportSize(viewport);
            await start(page);
            await addSource(page, 'xtream', { name: sourceName });
            await nav(page, 'Sources');

            const firstRow = page.locator('.source-row').first();
            const button = firstRow.getByRole('button', { name: control });
            const firstSource = firstRow.getByRole('button', {
                name: sourceName,
            });
            const phoneSetup = page.getByRole('button', {
                name: 'Add from phone',
                exact: true,
            });
            await expect(phoneSetup).toBeEnabled();
            await button.focus();
            await expect(button).toBeFocused();

            await page.keyboard.press('ArrowUp');
            await expect(phoneSetup).toBeFocused();

            await page.keyboard.press('ArrowDown');
            await expect(firstSource).toBeFocused();
        });
    }

    test(`vertical navigation moves one saved source row at a time at ${viewport.width}px`, async ({
        page,
    }) => {
        const secondName = 'Example';
        await page.setViewportSize(viewport);
        await start(page);
        await addSource(page, 'xtream', { name: sourceName });
        await addSource(page, 'xtream', { name: secondName });
        await nav(page, 'Sources');

        const rows = page.locator('.source-row');
        const first = rows.first().getByRole('button', { name: sourceName });
        const second = rows.nth(1).getByRole('button', { name: secondName });
        await second.focus();
        await expect(second).toBeFocused();
        await page.keyboard.press('ArrowUp');
        await expect(first).toBeFocused();
        await page.keyboard.press('ArrowDown');
        await expect(second).toBeFocused();

        const firstEdit = rows.first().getByRole('button', { name: 'Edit' });
        const secondEdit = rows.nth(1).getByRole('button', { name: 'Edit' });
        await secondEdit.focus();
        await expect(secondEdit).toBeFocused();
        await page.keyboard.press('ArrowUp');
        await expect(firstEdit).toBeFocused();
        await page.keyboard.press('ArrowDown');
        await expect(secondEdit).toBeFocused();
    });
}
