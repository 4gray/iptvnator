import { expect, test } from './pwa-mock.fixture';
import {
    addXtreamPortal,
    interceptPwaProviderRequests,
} from './sources-pwa.helpers';

/**
 * A touch tablet starts a catalog with the categories rail folded: beside
 * the rail an upright one has no room for the posters. The catalog's title
 * opens the categories as a popover, whose footer brings the rail back.
 */

// Declared here, not in the test: `isMobile` fails context creation in
// Firefox before a skip inside the test body could run.
test.skip(
    ({ browserName }) => browserName !== 'chromium',
    'Touch emulation (isMobile) is Chromium-only.'
);
test.use({
    viewport: { width: 820, height: 1180 },
    hasTouch: true,
    isMobile: true,
});

test('@mobile @xtream a touch tablet picks movie categories from the catalog title', async ({
    page,
    pwaMocks,
}) => {
    await interceptPwaProviderRequests(page);
    await page.goto('/');
    await addXtreamPortal(page, 'Synthetic Tablet Catalog', pwaMocks);

    // The rail is folded and the grid has the width.
    const rail = page.locator('app-workspace-shell-context-sidebar');
    await expect(rail.locator('.category-item').first()).toBeHidden();
    const cards = page.locator('mat-card[data-catalog-focus-key]');
    await expect(cards.first()).toBeVisible();
    const firstRow = await cards.evaluateAll((elements) => {
        const top = elements[0].getBoundingClientRect().top;
        return elements.filter(
            (element) => element.getBoundingClientRect().top === top
        ).length;
    });
    expect(firstRow).toBeGreaterThanOrEqual(4);

    // The title opens the categories and a pick replaces the grid.
    const dropdown = page.locator('[data-test-id="catalog-category-dropdown"]');
    await expect(dropdown).toHaveText(/All categories/);
    await dropdown.tap();
    const popover = page.locator('app-workspace-live-categories-popover');
    const category = popover.locator('.category-item').nth(2);
    const name = (await category.locator('.nav-item-label').innerText()).trim();
    await category.tap();
    await expect(popover).toBeHidden();
    await expect(dropdown).toHaveText(new RegExp(name));

    // A title's details take the whole content width.
    await cards.first().tap();
    const detail = page.locator('app-portal-detail-shell');
    await expect(detail.locator('h1')).toBeVisible();
    // The shell swaps in as the details load, so its box is polled.
    await expect
        .poll(async () => (await detail.boundingBox())?.width ?? 0)
        .toBeGreaterThan(700);
});

test('@mobile @xtream a touch tablet can pin the categories rail and fold it again', async ({
    page,
    pwaMocks,
}) => {
    await interceptPwaProviderRequests(page);
    await page.goto('/');
    await addXtreamPortal(page, 'Synthetic Tablet Catalog', pwaMocks);
    const rail = page.locator('app-workspace-shell-context-sidebar');
    const dropdown = page.locator('[data-test-id="catalog-category-dropdown"]');

    // The popover's footer brings the rail back, and the choice is kept.
    await dropdown.tap();
    await page
        .locator('[data-test-id="live-categories-popover-show-panel"]')
        .tap();
    await expect(rail.locator('.category-item').first()).toBeVisible();
    await expect(dropdown).toHaveCount(0);
    await page.reload();
    await expect(rail.locator('.category-item').first()).toBeVisible();

    // The rail's own chevron folds it again.
    await rail.locator('[data-test-id="context-hide-categories"]').tap();
    await expect(rail.locator('aside.context-panel')).toHaveClass(
        /context-panel--collapsed/
    );
    await expect(dropdown).toBeVisible();
});

test('@mobile @xtream a touch tablet reaches the categories from a category that is gone', async ({
    page,
    pwaMocks,
}) => {
    await interceptPwaProviderRequests(page);
    await page.goto('/');
    await addXtreamPortal(page, 'Synthetic Tablet Catalog', pwaMocks);
    await expect(
        page.locator('mat-card[data-catalog-focus-key]').first()
    ).toBeVisible();

    // A saved address of a category the portal no longer lists: no title,
    // so the view's own action opens the folded rail.
    await page.goto(page.url().replace(/\/vod.*$/, '/vod/987654321'));
    const choose = page.getByRole('button', { name: 'Choose category' });
    await expect(choose).toBeVisible();
    await choose.tap();
    const popover = page.locator('app-workspace-live-categories-popover');
    await popover.locator('.category-item').nth(2).tap();
    await expect(popover).toBeHidden();
    await expect(
        page.locator('[data-test-id="catalog-category-dropdown"]')
    ).toBeVisible();
});
