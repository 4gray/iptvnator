import { expect, test } from '@playwright/test';
import { start } from './helpers';

const plate = 'rgb(238, 243, 241)';

test('focus is a light plate and selection a fill, never a ring or a bar', async ({
    page,
}) => {
    await start(page);
    const navigation = page.getByRole('navigation');
    const current = navigation.locator('button[aria-current="page"]');
    const settings = navigation.getByRole('button', {
        name: 'Settings',
        exact: true,
    });
    await settings.focus();
    await expect(settings).toHaveCSS('background-color', plate);
    await expect(settings).toHaveCSS('outline-style', 'none');
    await expect(settings).toHaveCSS('box-shadow', 'none');

    await expect(current).not.toBeFocused();
    await expect(current).toHaveCSS('box-shadow', 'none');
    await expect(current).not.toHaveCSS('background-color', plate);
    await expect(current).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
});

test('pointer mode follows the pointer and ends with the next arrow key', async ({
    page,
}) => {
    await start(page);
    const root = page.locator('html');
    await expect(root).not.toHaveClass(/tv-pointer/);
    await page.mouse.move(600, 400);
    await page.mouse.move(640, 420);
    await expect(root).toHaveClass(/tv-pointer/);
    await page.keyboard.press('ArrowDown');
    await expect(root).not.toHaveClass(/tv-pointer/);
});
