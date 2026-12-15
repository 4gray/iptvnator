import { expect, test } from './fixtures';
import { addXtreamPortal, interceptXtreamRequests } from './xtream-series-playback.fixture';
import { applyUiTheme } from './ui-consistency.fixture';
import { configureMockProviderBackend } from './provider-target-route';
import { addStalkerPortal, interceptStalkerRequests } from './stalker-portal.fixture';

test.use({ serviceWorkers: 'block' });
const OUT = process.env['SHOT_DIR'] ?? '/tmp/shots';
const VIEWPORTS = [
    { width: 1100, height: 760 },
    { width: 390, height: 844 },
];

test('xtream account shots', async ({ page }) => {
    test.setTimeout(120_000);
    await page.route('https://**', (route) => route.abort());
    await configureMockProviderBackend(page);
    await interceptXtreamRequests(page);
    await page.goto('/');
    await addXtreamPortal(page);
    await applyUiTheme(page, true);
    for (const viewport of VIEWPORTS) {
        await page.setViewportSize(viewport);
        await page.locator('body').focus();
        await page.keyboard.press('Control+k');
        const palette = page.locator('app-workspace-command-palette');
        await palette.locator('input[type="search"]').fill('account');
        await palette.getByRole('button', { name: /Account info/i }).click();
        const dialog = page.getByRole('dialog');
        await expect(dialog.locator('.account-stat').first()).toBeVisible();
        await page.waitForTimeout(600);
        await page.screenshot({ path: `${OUT}/xtream-${viewport.width}.png` });
        await page.keyboard.press('Escape');
        await expect(dialog).toBeHidden();
    }
});

test('stalker account shots', async ({ page }) => {
    test.setTimeout(120_000);
    await configureMockProviderBackend(page);
    await page.goto('/');
    await interceptStalkerRequests(page);
    await addStalkerPortal(page);
    await applyUiTheme(page, true);
    for (const viewport of VIEWPORTS) {
        await page.setViewportSize(viewport);
        await page.locator('[data-test-id="playlist-switcher-trigger"]').click();
        await page
            .locator(
                'app-playlist-switcher-panel [role="option"][aria-current="true"] .source-row__more'
            )
            .click();
        await page.getByRole('menuitem', { name: 'Account info' }).click();
        const dialog = page.locator('mat-dialog-container');
        await expect(dialog.getByText('Mock Premium 180').first()).toBeVisible();
        await page.waitForTimeout(600);
        await page.screenshot({ path: `${OUT}/stalker-${viewport.width}.png` });
        await page.keyboard.press('Escape');
        await expect(dialog).toBeHidden();
    }
});
