import { expect, test } from './pwa-mock.fixture';
import {
    addXtreamPortal,
    interceptPwaProviderRequests,
} from './sources-pwa.helpers';

/**
 * A touch tablet held upright has no room for the categories rail beside a
 * catalog: the rail folds, and the catalog's title opens it as a popover.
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
    // A catalog has no rail to bring back.
    await expect(
        popover.locator('[data-test-id="live-categories-popover-show-panel"]')
    ).toHaveCount(0);
    await category.tap();
    await expect(popover).toBeHidden();
    await expect(dropdown).toHaveText(new RegExp(name));

    // A title's details take the whole content width.
    await cards.first().tap();
    const detail = page.locator('app-portal-detail-shell');
    await expect(detail.locator('h1')).toBeVisible();
    const box = await detail.boundingBox();
    expect(box!.width).toBeGreaterThan(700);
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
