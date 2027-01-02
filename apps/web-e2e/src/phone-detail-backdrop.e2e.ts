import { expect, test } from './pwa-mock.fixture';
import {
    addXtreamPortal,
    interceptPwaProviderRequests,
} from './sources-pwa.helpers';

/**
 * On a phone a title with a wide backdrop shows it as a band above the
 * title instead of behind the whole text column, and the kind eyebrow gives
 * its line to the title.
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

test('@mobile @xtream a phone shows the backdrop above the movie title', async ({
    page,
    pwaMocks,
}) => {
    await interceptPwaProviderRequests(page);
    // Artwork is served locally so the backdrop loads without the network.
    await page.route(
        (url) => url.port !== '4200',
        (route) =>
            route.request().resourceType() === 'image'
                ? route.fulfill({
                      contentType: 'image/svg+xml',
                      body: '<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720"><rect width="100%" height="100%" fill="#345"/></svg>',
                  })
                : route.fallback()
    );
    await page.goto('/');
    await addXtreamPortal(page, 'Synthetic Phone Detail', pwaMocks);

    const cards = page.locator('mat-card[data-catalog-focus-key]');
    await expect(cards.first()).toBeVisible();
    await cards.first().tap();

    const hero = page.locator('app-portal-detail-shell section.hero');
    const title = hero.locator('h1.details__title');
    await expect(title).toBeVisible();
    await expect(hero).not.toHaveClass(/hero--compact/);
    await expect(hero.locator('[data-test-id="detail-kind"]')).toBeHidden();

    // The artwork keeps a band of its own: the title starts well below the
    // hero's top edge, and the band ends before the actions.
    const top = (selector: string) =>
        hero
            .locator(selector)
            .first()
            .evaluate((element) => element.getBoundingClientRect());
    await expect
        .poll(async () => (await top('h1.details__title')).top)
        .toBeGreaterThan((await top(':scope')).top + 150);
    // The band shows a loaded image, not an empty layer.
    await expect
        .poll(() =>
            hero
                .locator('img.hero__backdrop-image')
                .evaluate((image: HTMLImageElement) => image.naturalWidth)
        )
        .toBeGreaterThan(0);
    const backdrop = await top('.hero__backdrop');
    const actions = await top('.action-buttons');
    expect(backdrop.bottom).toBeLessThan(actions.top);

    // The primary action takes the width the icon actions leave.
    const play = await top('app-detail-action-button');
    expect(play.width).toBeGreaterThan(180);

    // The title, the chips and the primary action fit the first screen.
    expect(actions.bottom).toBeLessThan(844 - 56);
});
