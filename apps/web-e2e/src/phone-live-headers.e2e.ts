import { expect, test } from './pwa-mock.fixture';
import {
    addStalkerPortal,
    addXtreamPortal,
    interceptPwaProviderRequests,
} from './sources-pwa.helpers';

/**
 * The two rows above a phone's live channel list: the workspace header keeps
 * a readable search field beside the guide button, and the overview's title
 * shares its row with the view switch on both portal types.
 */

// Declared here, not in the test: `isMobile` fails context creation in
// Firefox before a skip inside the test body could run.
test.skip(
    ({ browserName }) => browserName !== 'chromium',
    'Touch emulation (isMobile) is Chromium-only.'
);
test.use({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
});

test('@mobile @pwa @xtream the header search keeps its word beside the guide button', async ({
    page,
    pwaMocks,
}) => {
    await interceptPwaProviderRequests(page);
    await page.goto('/');
    await addXtreamPortal(page, 'Synthetic Phone Live', pwaMocks);
    await page.goto(page.url().replace(/\/vod.*$/, '/live'));
    await expect(
        page.locator(
            'app-workspace-shell-header .header-shortcut:not(.header-sidebar-toggle)'
        )
    ).toBeVisible();

    const input = page.locator('#workspace-shell-search-input');
    await expect(input).toHaveAttribute('placeholder', 'Search');
    // A placeholder does not count towards scrollWidth, so its text is
    // measured in the field's own font.
    await expect
        .poll(() =>
            input.evaluate((element: HTMLInputElement) => {
                const context = document
                    .createElement('canvas')
                    .getContext('2d');
                if (!context) return -1;
                context.font = getComputedStyle(element).font;
                return (
                    element.clientWidth -
                    context.measureText(element.placeholder).width
                );
            })
        )
        .toBeGreaterThanOrEqual(0);
});

test('@mobile @pwa @stalker the live overview title shares its row with the view switch', async ({
    page,
    pwaMocks,
}) => {
    await interceptPwaProviderRequests(page);
    await page.goto('/');
    await addStalkerPortal(page, 'Synthetic Phone Portal', pwaMocks);
    await page.goto(page.url().replace(/\/vod.*$/, '/itv'));

    const overview = page.locator('app-stalker-itv-all-items');
    const title = overview.locator('.category-title');
    const toggle = overview.locator('.view-toggle');
    await expect(title).toBeVisible();
    await expect(toggle).toBeVisible();
    await expect
        .poll(async () => {
            const titleBox = await title.boundingBox();
            const toggleBox = await toggle.boundingBox();
            if (!titleBox || !toggleBox) return Number.NaN;
            return Math.abs(
                titleBox.y +
                    titleBox.height / 2 -
                    (toggleBox.y + toggleBox.height / 2)
            );
        })
        .toBeLessThan(12);
    // The title is not squeezed out by the switch.
    await expect
        .poll(() =>
            title.evaluate(
                (element) => element.scrollWidth <= element.clientWidth
            )
        )
        .toBe(true);
});
