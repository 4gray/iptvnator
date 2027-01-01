import { expect, test } from './pwa-mock.fixture';
import {
    addXtreamPortal,
    interceptPwaProviderRequests,
} from './sources-pwa.helpers';

/**
 * The guide strip under the player shows a programme's Details button on
 * hover or keyboard focus. A touch screen has neither: a tap selects the
 * programme, and the selected programme keeps its buttons.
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

test('@mobile @xtream @epg a tapped programme in the guide strip shows its Details button', async ({
    page,
    pwaMocks,
}) => {
    await interceptPwaProviderRequests(page);
    await page.goto('/');
    await addXtreamPortal(page, 'Synthetic Touch Guide', pwaMocks);
    await page.goto(`${page.url().replace(/\/vod.*$/, '')}/live`);
    const layout = page.locator('app-live-stream-layout');
    await layout.locator('mat-card, app-channel-list-item').first().tap();

    const timeline = page.locator('app-epg-timeline');
    const block = timeline.locator('.epg-timeline__block.is-now').first();
    await expect(block).toBeVisible();
    const info = block.locator('.epg-timeline__info');
    await expect(info).toHaveCSS('opacity', '0');

    await block.locator('.epg-timeline__block-main').tap();
    await expect(block).toHaveClass(/is-selected/);
    // Focus moves with the tap; the button must not depend on it.
    await page.evaluate(() => (document.activeElement as HTMLElement).blur());
    await expect(info).toHaveCSS('opacity', '1');
});
