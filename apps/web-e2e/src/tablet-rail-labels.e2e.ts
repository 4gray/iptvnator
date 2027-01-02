import type { Page } from '@playwright/test';
import { expect, test } from './pwa-mock.fixture';
import {
    addXtreamPortal,
    interceptPwaProviderRequests,
} from './sources-pwa.helpers';

/**
 * Touch tablets have no hover, so the rail's tooltips never show there:
 * each icon carries its name below it and the rail column is wider. A
 * window with a mouse, and a phone on its side, keep the icon rail.
 */
const TABLET = { width: 820, height: 1180 };

test.use({ viewport: TABLET, hasTouch: true, isMobile: true });

const rail = (page: Page) => page.locator('.app-rail');
const labels = (page: Page) =>
    rail(page).locator('.rail-link-label').allInnerTexts();

// Declared here, not in the test: `isMobile` fails context creation in
// Firefox before a skip inside the test body could run.
test.skip(
    ({ browserName }) => browserName !== 'chromium',
    'Touch tablet emulation (isMobile) is Chromium-only.'
);

test('@tablet @pwa @xtream a touch tablet names the rail icons', async ({
    page,
    pwaMocks,
}, testInfo) => {
    await interceptPwaProviderRequests(page);
    await page.goto('/workspace/dashboard');

    await expect(rail(page)).toBeVisible();
    expect(await labels(page)).toEqual([
        'Dashboard',
        'Sources',
        'Favorites',
        'Recently viewed',
        'Settings',
    ]);

    await addXtreamPortal(page, 'Tablet Rail Portal', pwaMocks);
    await expect(
        rail(page).locator('.rail-context-region .rail-link-label').first()
    ).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath('rail-labels.png') });

    // Every label stays inside its link, and every link inside the rail.
    const box = await rail(page).boundingBox();
    expect(box!.width).toBe(72);
    const overflow = await rail(page).evaluate((element) => {
        const railBox = element.getBoundingClientRect();
        return [...element.querySelectorAll('.rail-link-label')]
            .map((label) => {
                const link = label.parentElement!.getBoundingClientRect();
                const text = label.getBoundingClientRect();
                return (
                    text.left < link.left ||
                    text.right > link.right ||
                    link.left < railBox.left ||
                    link.right > railBox.right ||
                    link.height < 44
                );
            })
            .filter(Boolean).length;
    });
    expect(overflow).toBe(0);
    expect(
        await page.evaluate(
            () => document.documentElement.scrollWidth <= window.innerWidth
        )
    ).toBe(true);

    // A labelled link still navigates, and marks the current page.
    const sources = rail(page).getByRole('link', { name: 'Sources' });
    await sources.tap();
    await expect(page).toHaveURL(/\/workspace\/sources/);
    await expect(sources).toHaveAttribute('aria-current', 'page');

    // A phone on its side is wide enough for the rail, but too short for
    // taller links: the icons stay alone there.
    await page.setViewportSize({ width: 844, height: 390 });
    await expect(rail(page).locator('.rail-link-label')).toHaveCount(0);
    expect((await rail(page).boundingBox())!.width).toBe(60);
});
