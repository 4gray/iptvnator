import type { Page } from '@playwright/test';
import { expect, test } from './pwa-mock.fixture';
import {
    addXtreamPortal,
    interceptPwaProviderRequests,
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

// Declared here, not in the test: `isMobile` fails context creation in
// Firefox before a skip inside the test body could run.
test.skip(
    ({ browserName }) => browserName !== 'chromium',
    'Touch phone emulation (isMobile) is Chromium-only.'
);

test('@mobile @pwa @xtream touch phones navigate from a bottom tab bar', async ({
    page,
    pwaMocks,
}, testInfo) => {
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
    await addXtreamPortal(page, 'Tab Bar Portal', pwaMocks);

    // Inside a source the bar shows its sections; the collections move to
    // More beside Settings.
    await expect
        .poll(() => tabLabels(page))
        .toEqual(['Dashboard', 'Movies', 'Live TV', 'Series', 'More']);
    await expect(
        tabBar(page).getByRole('link', { name: /Movies/ })
    ).toHaveAttribute('aria-current', 'page');

    // One 48px header row is all the chrome above the content, and its
    // controls share a height.
    const header = await page.locator('.workspace-header').boundingBox();
    expect(header!.y).toBe(0);
    expect(header!.height).toBeLessThanOrEqual(50);
    const switcher = await page
        .locator('.playlist-switcher-trigger')
        .boundingBox();
    const search = await page.locator('.search-field').boundingBox();
    expect(search!.height).toBe(switcher!.height);
    expect(search!.y).toBe(switcher!.y);
    expect(search!.x + search!.width).toBeLessThanOrEqual(390 - 8);
    await page.screenshot({ path: testInfo.outputPath('tab-bar-source.png') });

    // The source switcher opens inside the screen, not past its right edge.
    await page.locator('.playlist-switcher-trigger').click();
    const switcherPanel = page.locator('app-playlist-switcher-panel');
    await expect(switcherPanel.getByRole('option').first()).toBeVisible();
    const panelBox = await switcherPanel.boundingBox();
    expect(panelBox!.x).toBeGreaterThanOrEqual(8);
    expect(panelBox!.x + panelBox!.width).toBeLessThanOrEqual(390 - 8);
    await page.screenshot({
        path: testInfo.outputPath('source-switcher.png'),
    });
    await page.keyboard.press('Escape');
    await expect(switcherPanel).toBeHidden();

    await page.locator('[data-test-id="workspace-tab-bar-more"]').click();
    // More is a bottom sheet: the full width, at the bottom of the screen.
    const sheet = page.locator('[data-test-id="workspace-tab-bar-sheet"]');
    for (const name of [
        'Recently added',
        'Sources',
        'Global favorites',
        'Recently viewed',
    ]) {
        await expect(
            sheet.getByRole('link', { name, exact: true })
        ).toBeVisible();
    }
    await expect(
        sheet.getByRole('button', { name: 'Add source', exact: true })
    ).toBeVisible();
    // It slides up: wait until it rests on the bottom edge.
    const container = page.locator('mat-bottom-sheet-container');
    await expect
        .poll(async () => {
            const box = await container.boundingBox();
            return box ? Math.round(box.y + box.height) : 0;
        })
        .toBe(844);
    const sheetBox = await container.boundingBox();
    expect(sheetBox!.x).toBe(0);
    expect(sheetBox!.width).toBe(390);
    await page.screenshot({ path: testInfo.outputPath('tab-bar-more.png') });
    await sheet.getByRole('link', { name: 'Settings', exact: true }).click();
    await expect(sheet).toHaveCount(0);
    await expect(page).toHaveURL(/workspace\/settings/);
    await expect(
        page.locator('[data-test-id="workspace-tab-bar-more"]')
    ).toHaveClass(/is-active/);

    await tabBar(page)
        .getByRole('link', { name: /Live TV/ })
        .click();
    await expect(page).toHaveURL(/xtreams.*live/);
});

// iOS reports the safe area (home indicator, rounded corners) only to a page
// that asks for `viewport-fit=cover`; Chromium has no such inset to emulate,
// so this pins the request itself and what must not sit on the bar.
test('@mobile @pwa @settings the tab bar owns the bottom edge: toasts float above it', async ({
    page,
}) => {
    await page.goto('/workspace/settings/appearance');
    await expect(page.locator('meta[name="viewport"]')).toHaveAttribute(
        'content',
        /viewport-fit=cover/
    );
    expect(
        await tabBar(page).evaluate(
            (bar) => getComputedStyle(bar.parentElement!).paddingBottom
        )
    ).toBe('0px');

    await page
        .locator('[data-test-id="cover-titles-toggle"]')
        .getByRole('switch')
        .tap();
    await page.locator('[data-test-id="save-settings"]').tap();
    const toast = page.locator('.mat-mdc-snack-bar-container').last();
    await expect(toast).toBeVisible();
    const toastBox = await toast.boundingBox();
    const barBox = await tabBar(page).boundingBox();
    expect(toastBox!.y + toastBox!.height).toBeLessThanOrEqual(barBox!.y);

    // The settings toast has its own, more specific offset. An ordinary
    // toast must clear the bar too: with Material's snack-bar styles now
    // on the page (they load with the first toast and set `margin: 8px`),
    // a bare container still gets the bar's height plus 8px.
    const ordinaryMargin = await page.evaluate(() => {
        const probe = document.createElement('div');
        probe.className = 'mat-mdc-snack-bar-container';
        document.body.append(probe);
        const margin = getComputedStyle(probe).marginBottom;
        probe.remove();
        return margin;
    });
    expect(ordinaryMargin).toBe('68px');
});
