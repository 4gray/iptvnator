import type { Page } from '@playwright/test';
import { setInputValue } from './e2e-helpers';
import { expect, test } from './pwa-mock.fixture';
import {
    interceptPwaProviderRequests,
    XTREAM_MOCK_SERVER,
} from './sources-pwa.helpers';

/**
 * Touch phones navigate from a bottom tab bar: Home, the open source's
 * sections and More, which keeps every other rail destination plus Add
 * source and Settings. A narrow window with a mouse keeps the top rail
 * (mobile-layout.e2e.ts covers that bar).
 */
test.use({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
});

const tabBar = (page: Page) =>
    page.locator('[data-test-id="workspace-tab-bar"]');
const tabLabels = (page: Page) =>
    tabBar(page).locator('.tab-bar__label').allInnerTexts();

test('@mobile @pwa @xtream touch phones navigate from a bottom tab bar', async ({
    browserName,
    page,
    pwaMocks,
}, testInfo) => {
    test.skip(
        browserName !== 'chromium',
        'Touch phone emulation (isMobile) is Chromium-only.'
    );
    await interceptPwaProviderRequests(page);
    await page.goto('/workspace/dashboard');

    // The top rail gives way to the bar, which sits at the bottom edge.
    await expect(page.locator('.app-rail')).toBeHidden();
    await expect(tabBar(page)).toBeVisible();
    const bar = await tabBar(page).boundingBox();
    expect(Math.round(bar!.y + bar!.height)).toBeLessThanOrEqual(844);
    expect(bar!.y).toBeGreaterThan(844 - 90);
    await expect(
        page.locator('[data-test-id="header-add-source"]')
    ).toBeHidden();
    expect(await tabLabels(page)).toEqual([
        'Dashboard',
        'Sources',
        'Favorites',
        'Recently viewed',
        'More',
    ]);
    await expect(
        tabBar(page).getByRole('link', { name: /Dashboard/ })
    ).toHaveAttribute('aria-current', 'page');
    await page.screenshot({ path: testInfo.outputPath('tab-bar-home.png') });

    // Add source lives under More now.
    await page.locator('[data-test-id="workspace-tab-bar-more"]').click();
    await page.locator('[data-test-id="workspace-tab-bar-add-source"]').click();
    const dialog = page.locator('mat-dialog-container');
    await expect(dialog).toBeVisible();
    await dialog.getByRole('radio', { name: /Xtream credentials/i }).click();
    await setInputValue(dialog.locator('#title'), 'Tab Bar Portal');
    await setInputValue(dialog.locator('#serverUrl'), XTREAM_MOCK_SERVER);
    await setInputValue(dialog.locator('#username'), pwaMocks.username);
    await setInputValue(dialog.locator('#password'), pwaMocks.password);
    const add = dialog.getByRole('button', { name: 'Add source', exact: true });
    await expect(add).toBeEnabled({ timeout: 10_000 });
    await add.click();
    await expect(dialog).toBeHidden();
    await page.waitForURL(/xtreams.*vod/);

    // Inside a source the bar shows its sections; the collections move to
    // More beside Settings.
    await expect
        .poll(() => tabLabels(page))
        .toEqual(['Dashboard', 'Movies', 'Live TV', 'Series', 'More']);
    await expect(
        tabBar(page).getByRole('link', { name: /Movies/ })
    ).toHaveAttribute('aria-current', 'page');
    await page.screenshot({ path: testInfo.outputPath('tab-bar-source.png') });

    await page.locator('[data-test-id="workspace-tab-bar-more"]').click();
    const menu = page.getByRole('menu');
    for (const name of [
        'Recently added',
        'Sources',
        'Global favorites',
        'Recently viewed',
        'Add source',
        'Settings',
    ]) {
        await expect(
            menu.getByRole('menuitem', { name, exact: true })
        ).toBeVisible();
    }
    await page.screenshot({ path: testInfo.outputPath('tab-bar-more.png') });
    await menu.getByRole('menuitem', { name: 'Settings', exact: true }).click();
    await expect(page).toHaveURL(/workspace\/settings/);
    await expect(
        page.locator('[data-test-id="workspace-tab-bar-more"]')
    ).toHaveClass(/is-active/);

    await tabBar(page)
        .getByRole('link', { name: /Live TV/ })
        .click();
    await expect(page).toHaveURL(/xtreams.*live/);
});
