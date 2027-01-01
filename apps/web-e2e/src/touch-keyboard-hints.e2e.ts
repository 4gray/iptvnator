import { expect, test } from './pwa-mock.fixture';
import {
    addXtreamPortal,
    interceptPwaProviderRequests,
} from './sources-pwa.helpers';

/**
 * A touch screen of any width has no keys to hint at: the header's palette
 * trigger shows its icon, and the source switcher drops its key legend.
 */

// Declared here, not in the test: `isMobile` fails context creation in
// Firefox before a skip inside the test body could run.
test.skip(
    ({ browserName }) => browserName !== 'chromium',
    'Touch emulation (isMobile) is Chromium-only.'
);
test.use({
    viewport: { width: 1180, height: 820 },
    hasTouch: true,
    isMobile: true,
});

test('@mobile @xtream a touch tablet shows no keyboard hints', async ({
    page,
    pwaMocks,
}, testInfo) => {
    await interceptPwaProviderRequests(page);
    await page.goto('/');
    await addXtreamPortal(page, 'Synthetic Touch Hints', pwaMocks);
    await page.goto(`${page.url().replace(/\/vod.*$/, '')}/live`);

    const trigger = page.locator('.command-trigger');
    await expect(trigger.locator('.command-trigger__shortcut')).toBeHidden();
    await expect(trigger.locator('.command-trigger__icon')).toBeVisible();
    // The guide button is not the grid icon of the view switch below it.
    await expect(
        page.locator('[data-test-id="xtream-epg-guide"] mat-icon')
    ).toHaveText('view_timeline');
    await page.screenshot({ path: testInfo.outputPath('header.png') });

    await page.locator('.playlist-switcher-trigger').tap();
    const switcher = page.locator('app-playlist-switcher-panel');
    await expect(switcher.locator('.switcher__search input')).toBeVisible();
    await expect(switcher.locator('.switcher__search kbd')).toBeHidden();
    await expect(switcher.locator('.switcher__hints')).toBeHidden();
    await expect(switcher.locator('.switcher__all')).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath('switcher.png') });

    // The command palette drops its key legend on touch too.
    await page.keyboard.press('Escape');
    await trigger.tap();
    const palette = page.locator('.palette-search');
    await expect(palette.locator('input')).toBeVisible();
    await expect(page.locator('.palette-search__kbd').first()).toBeHidden();
});
