import { expect, test } from '@playwright/test';

/**
 * With no sources the switcher has nothing to search: it names the state and
 * offers to add a source, and a mascot drawing that cannot load leaves no
 * broken-image box on the empty pages.
 */
test('the source switcher offers to add a source when there are none', async ({
    page,
}) => {
    await page.goto('/workspace/dashboard');
    await page.locator('.playlist-switcher-trigger').click();
    const panel = page.locator('app-playlist-switcher-panel');

    await expect(panel.getByText('No sources yet')).toBeVisible();
    await expect(panel.locator('.switcher__search')).toBeHidden();
    await expect(panel.locator('.switcher__empty')).toHaveCount(0);

    const add = panel.getByRole('button', { name: 'Add source' }).last();
    await expect(add).toBeFocused();
    await add.click();
    await expect(
        page.getByRole('dialog', { name: 'Add source' })
    ).toBeVisible();
});

test('an empty page drops a mascot drawing that fails to load', async ({
    page,
}) => {
    await page.route('**/assets/images/mascot/**', (route) => route.abort());
    await page.goto('/workspace/global-favorites');

    await expect(
        page.locator('app-standby-view h1, app-standby-view h2')
    ).toBeVisible();
    await expect(page.locator('.standby__mascot-image')).toHaveCount(0);
});
