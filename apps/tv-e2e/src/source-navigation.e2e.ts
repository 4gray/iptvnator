import { expect, test } from '@playwright/test';
import { addSource, nav, start } from './helpers';

test('one ArrowUp from the first source row focuses phone setup', async ({
    page,
}) => {
    await start(page);
    await addSource(page, 'xtream', { name: 'Example source' });
    await nav(page, 'Sources');

    const firstSource = page
        .locator('.source-row')
        .first()
        .getByRole('button')
        .first();
    await firstSource.focus();
    await expect(firstSource).toBeFocused();

    await page.keyboard.press('ArrowUp');

    await expect(
        page.getByRole('button', { name: 'Add from phone', exact: true })
    ).toBeFocused();
});
