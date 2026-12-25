import { expect, test } from '@playwright/test';
import { nav, start } from './helpers';

test('TV language changes on Save and survives a restart', async ({ page }) => {
    await start(page);
    await nav(page, 'Settings');
    await page.getByText('Appearance', { exact: true }).first().click();
    await page.locator('[data-focus="settings:language:value"]').click();
    await page.getByRole('option', { name: 'Deutsch' }).click();
    const settings = page.locator('[data-focus="nav:settings"]');
    await expect(settings).toContainText('Settings');
    await page.locator('[data-focus="settings:layout:save"]').click();
    await expect(settings).toContainText('Optionen');
    await expect(page.locator('html')).toHaveAttribute('lang', 'de');
    await page.reload();
    await expect(settings).toContainText('Optionen');
});
