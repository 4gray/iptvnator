import { expect, test, type Page } from '@playwright/test';
import { addSource, chooseTv, nav, start } from './helpers';

const pageColour = (page: Page) =>
    page.evaluate(
        () => getComputedStyle(document.documentElement).backgroundColor
    );
const graphite = 'rgb(11, 16, 24)';
const nord = 'rgb(36, 41, 51)';

test('a TV theme previews at once, saves, survives a restart and reverts unsaved', async ({
    page,
}) => {
    await start(page);
    await addSource(page, 'xtream');
    await nav(page, 'Settings');
    await page.getByRole('tab', { name: 'Appearance', exact: false }).click();
    expect(await pageColour(page)).toBe(graphite);
    const theme = page.getByRole('combobox', { name: 'Theme', exact: true });
    await expect(theme).toContainText('Graphite');

    // Choosing shows the colours before Save.
    await chooseTv(page, 'Theme', 'nord');
    await expect(theme).toContainText('Nord');
    await expect.poll(() => pageColour(page)).toBe(nord);
    // The focus plate follows the theme and stays light.
    await theme.focus();
    await expect(theme).toHaveCSS('background-color', 'rgb(243, 245, 248)');

    // Leaving without saving restores the saved theme.
    await nav(page, 'Home');
    await expect.poll(() => pageColour(page)).toBe(graphite);

    await nav(page, 'Settings');
    await page.getByRole('tab', { name: 'Appearance', exact: false }).click();
    await chooseTv(page, 'Theme', 'nord');
    await page
        .getByRole('button', { name: 'Save settings', exact: true })
        .click();
    await expect(page.getByRole('status')).toContainText('saved');
    await nav(page, 'Home');
    expect(await pageColour(page)).toBe(nord);

    await page.reload();
    await expect(page.locator('nav [data-focus="nav:home"]')).toBeVisible();
    await expect.poll(() => pageColour(page)).toBe(nord);

    // Graphite clears every override.
    await nav(page, 'Settings');
    await page.getByRole('tab', { name: 'Appearance', exact: false }).click();
    await chooseTv(page, 'Theme', 'graphite');
    await expect.poll(() => pageColour(page)).toBe(graphite);
    expect(
        await page.evaluate(() => document.documentElement.style.length)
    ).toBe(0);
});
