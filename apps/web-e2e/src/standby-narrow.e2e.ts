import { expect, test } from './pwa-mock.fixture';
import {
    addXtreamPortal,
    interceptPwaProviderRequests,
} from './sources-pwa.helpers';

/**
 * An empty screen in a pane too narrow for the mascot beside the copy: the
 * mascot stands on top of the bottom-aligned copy instead of leaving the
 * room above it blank.
 */

// Declared here, not in the test: `isMobile` fails context creation in
// Firefox before a skip inside the test body could run.
test.skip(
    ({ browserName }) => browserName !== 'chromium',
    'Touch phone emulation (isMobile) is Chromium-only.'
);
test.use({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
});

test('@mobile @xtream an empty screen on a phone shows its mascot above the copy', async ({
    page,
    pwaMocks,
}) => {
    await interceptPwaProviderRequests(page);
    await page.goto('/');
    await addXtreamPortal(page, 'Synthetic Empty States', pwaMocks);
    await page.goto('/workspace/global-favorites');

    const standby = page.locator('app-standby-view');
    const mascot = standby.locator('.standby__mascot');
    const copy = standby.locator('.standby__copy');
    await expect(copy).toBeVisible();
    await expect(mascot.locator('.standby__mascot-image')).toBeVisible();
    const [mascotBox, copyBox, hostBox] = [
        await mascot.boundingBox(),
        await copy.boundingBox(),
        await standby.boundingBox(),
    ];
    // A figure worth showing, inside the pane, and clear of the text.
    expect(mascotBox!.height).toBeGreaterThan(160);
    expect(mascotBox!.y).toBeGreaterThanOrEqual(hostBox!.y);
    expect(mascotBox!.x + mascotBox!.width).toBeLessThanOrEqual(390);
    expect(mascotBox!.y + mascotBox!.height).toBeLessThanOrEqual(copyBox!.y);

    // A landscape phone has no room above the copy: no figure, and the copy
    // keeps the pane.
    await page.setViewportSize({ width: 844, height: 390 });
    await expect(mascot.locator('.standby__mascot-image')).toBeHidden();
    await expect(copy).toBeInViewport();
});
