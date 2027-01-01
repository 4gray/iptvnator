import { expect, test } from './pwa-mock.fixture';
import {
    addXtreamPortal,
    interceptPwaProviderRequests,
} from './sources-pwa.helpers';

/**
 * The programme guide on a touch phone: no keyboard hints, no zoom slider,
 * the two fields on one row, and a channel column narrow enough to leave the
 * programmes most of the width.
 */
test.use({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
});

// Declared here, not in the test: `isMobile` fails context creation in
// Firefox before a skip inside the test body could run.
test.skip(
    ({ browserName }) => browserName !== 'chromium',
    'Touch phone emulation (isMobile) is Chromium-only.'
);

test('@mobile @pwa @xtream the guide drops keyboard chrome on a touch phone', async ({
    page,
    pwaMocks,
}, testInfo) => {
    await interceptPwaProviderRequests(page);
    await page.goto('/');
    await addXtreamPortal(page, 'Phone Guide Portal', pwaMocks);
    await page.goto(page.url().replace(/\/vod.*$/, '/live'));
    // The overview is a grid or a list, whichever the phone defaults to.
    await page
        .locator('.live-all-items-content')
        .locator('app-grid-list mat-card, app-channel-list-item')
        .first()
        .click();
    // The guide button sits in the panel under the player, which may open
    // as its one-line strip on a phone.
    const guideButton = page.locator('.epg-timeline__guide');
    const panelToggle = page.locator('.epg-timeline__collapse');
    await expect(panelToggle).toBeVisible();
    if (!(await guideButton.isVisible())) {
        await panelToggle.click();
    }
    await guideButton.click();

    const guide = page.locator('app-epg-guide');
    await expect(
        guide.getByRole('grid', { name: 'Programme guide' })
    ).toBeVisible();
    await expect(guide.locator('.epg-guide__keys')).toBeHidden();
    await expect(guide.locator('.guide-toolbar__zoom')).toBeHidden();
    await expect(page.locator('.now-playing__close kbd')).toBeHidden();
    await expect(guide.locator('.epg-guide-row__num').first()).toBeHidden();

    // The two fields share a row, and the switch shows its label: no
    // tooltip names it on a touch screen.
    const fields = guide.locator('.guide-toolbar__input');
    await expect(fields).toHaveCount(2);
    const [filterBox, searchBox] = [
        await fields.nth(0).boundingBox(),
        await fields.nth(1).boundingBox(),
    ];
    expect(searchBox!.y).toBe(filterBox!.y);
    expect(filterBox!.width).toBeGreaterThan(140);
    expect(searchBox!.x + searchBox!.width).toBeLessThanOrEqual(390);
    const toggle = await guide.locator('.guide-toolbar__toggle').boundingBox();
    expect(toggle!.y + toggle!.height).toBeLessThanOrEqual(filterBox!.y);
    await expect(guide.locator('.guide-toolbar__toggle span')).toBeInViewport();
    // A channel name may take two lines of its 132px column.
    await expect(guide.locator('.epg-guide-row__name b').first()).toHaveCSS(
        'white-space',
        'normal'
    );
    await page.screenshot({ path: testInfo.outputPath('phone-guide.png') });

    const cell = await guide
        .locator('.epg-guide-row__channel-cell')
        .first()
        .boundingBox();
    expect(cell!.width).toBe(132);

    // Rotated out of the phone layout and back, the column follows.
    const cellWidth = () =>
        guide
            .locator('.epg-guide-row__channel-cell')
            .first()
            .evaluate((el) => el.getBoundingClientRect().width);
    await page.setViewportSize({ width: 844, height: 390 });
    await expect.poll(cellWidth).toBe(232);
    await page.setViewportSize({ width: 390, height: 844 });
    await expect.poll(cellWidth).toBe(132);

    // A landscape phone keeps the toolbar on one scrolling row, where the
    // fields hold their own widths instead of sharing what is left.
    await page.setViewportSize({ width: 568, height: 320 });
    const fieldWidth = (index: number) =>
        fields.nth(index).evaluate((el) => el.getBoundingClientRect().width);
    await expect.poll(() => fieldWidth(0)).toBeGreaterThanOrEqual(120);
    await expect.poll(() => fieldWidth(1)).toBeGreaterThanOrEqual(120);
});
