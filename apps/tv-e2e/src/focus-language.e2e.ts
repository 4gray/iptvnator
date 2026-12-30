import { expect, test } from '@playwright/test';
import { addSource, nav, start } from './helpers';

const plate = 'rgb(242, 245, 250)';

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

test('pointer mode ends when a grid handles the arrow key itself', async ({
    page,
}) => {
    await start(page);
    await addSource(page, 'xtream');
    await nav(page, 'Movies');
    const card = page.locator('.poster-grid .poster-card').first();
    await card.focus();
    const root = page.locator('html');
    await page.mouse.move(600, 400);
    await page.mouse.move(640, 420);
    await expect(root).toHaveClass(/tv-pointer/);
    await page.keyboard.press('ArrowRight');
    await expect(root).not.toHaveClass(/tv-pointer/);
});

test('a focused unselected filter keeps dark text on the plate', async ({
    page,
}) => {
    await start(page);
    await nav(page, 'Sources');
    const tab = page
        .locator('.filters button[aria-pressed="false"]:not(:disabled)')
        .first();
    await tab.focus();
    await expect(tab).toHaveCSS('background-color', plate);
    await expect(tab).toHaveCSS('color', 'rgb(11, 16, 24)');
});

test('rail arrows, disabled ones included, show only in pointer mode', async ({
    page,
}) => {
    await start(page);
    await addSource(page, 'xtream');
    await nav(page, 'Home');
    const arrows = page.locator('.rail-arrow');
    await expect(arrows.first()).toBeAttached();
    const opacities = () =>
        arrows.evaluateAll((all) =>
            all.map((a) => getComputedStyle(a).opacity)
        );
    // Adding the source used the pointer; a remote key leaves pointer mode.
    await page.keyboard.press('ArrowDown');
    expect(new Set(await opacities())).toEqual(new Set(['0']));
    await page.mouse.move(600, 400);
    await page.mouse.move(640, 420);
    // At the compact left edge, a disabled arrow would cover the first card.
    const rail = page
        .locator('main .horizontal-rail')
        .filter({
            has: page.locator('.rail-arrow-right'),
        })
        .first();
    const left = rail.locator('.rail-arrow-left');
    const right = rail.locator('.rail-arrow-right');
    await expect(left).toBeDisabled();
    await expect(left).toHaveCSS('opacity', '0');
    await expect(left).toHaveCSS('pointer-events', 'none');
    await expect(right).toHaveCSS('opacity', '1');
    await rail.locator('[data-tv-horizontal]').evaluate((row) => {
        row.scrollLeft = row.scrollWidth;
    });
    await expect(left).toBeEnabled();
    await expect(left).toHaveCSS('opacity', '1');
    await expect(right).toBeDisabled();
    await expect(right).toHaveCSS('opacity', '0.4');
    expect(await opacities()).toEqual(
        await arrows.evaluateAll((items) =>
            items.map((item) => {
                if (item.matches('main .rail-arrow-left:disabled')) return '0';
                return item.matches(':disabled') ? '0.4' : '1';
            })
        )
    );
    await page.keyboard.press('ArrowDown');
    expect(new Set(await opacities())).toEqual(new Set(['0']));
});

test('text and titles render in the bundled fonts', async ({ page }) => {
    await start(page);
    const loaded = await page.evaluate(async () => {
        const faces = [
            'Atkinson Hyperlegible Next Variable',
            'Archivo Variable',
        ];
        await Promise.all(
            faces.map((face) => document.fonts.load(`600 28px "${face}"`))
        );
        return faces.map((face) =>
            Array.from(document.fonts).some(
                (font) =>
                    font.family.replace(/["']/g, '') === face &&
                    font.status === 'loaded'
            )
        );
    });
    expect(loaded).toEqual([true, true]);
    await expect(page.locator('body')).toHaveCSS(
        'font-family',
        /Atkinson Hyperlegible Next Variable/
    );
});

test('remote directional press moves once and release ends repeat', async ({
    page,
}) => {
    await start(page);
    const navigation = page.getByRole('navigation');
    const buttons = navigation.getByRole('button');
    await buttons.nth(0).focus();
    await page.keyboard.press('ArrowDown');
    await expect(buttons.nth(1)).toBeFocused();
    await page.keyboard.down('ArrowDown');
    await expect(buttons.nth(2)).toBeFocused();
    await page.waitForTimeout(100);
    await page.keyboard.down('ArrowDown');
    await expect(buttons.nth(3)).toBeFocused();
    await page.keyboard.up('ArrowDown');
    await page.waitForTimeout(180);
    await expect(buttons.nth(3)).toBeFocused();
});
