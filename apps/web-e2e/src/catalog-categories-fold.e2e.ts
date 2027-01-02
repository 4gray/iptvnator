import { expect, test } from './pwa-mock.fixture';
import {
    addXtreamPortal,
    interceptPwaProviderRequests,
} from './sources-pwa.helpers';

/**
 * With a mouse a catalog starts with its categories rail open. The rail's
 * chevron and Cmd/Ctrl+B fold it, the catalog's title then lists the
 * categories, and the choice survives a reload.
 */
test.use({ viewport: { width: 1280, height: 800 } });

test('@xtream @web the movie categories rail folds into the catalog title', async ({
    page,
    pwaMocks,
}, testInfo) => {
    await interceptPwaProviderRequests(page);
    await page.goto('/');
    await addXtreamPortal(page, 'Synthetic Catalog Fold', pwaMocks);

    const rail = page.locator('app-workspace-shell-context-sidebar');
    const firstCategory = rail.locator('.category-item').first();
    // A folded rail keeps its rows in the DOM, inert and without width.
    const panel = rail.locator('aside.context-panel');
    const FOLDED = /context-panel--collapsed/;
    const dropdown = page.locator('[data-test-id="catalog-category-dropdown"]');
    const cards = page.locator('mat-card[data-catalog-focus-key]');
    const cardsInFirstRow = () =>
        cards.evaluateAll((elements) => {
            const top = elements[0].getBoundingClientRect().top;
            return elements.filter(
                (element) => element.getBoundingClientRect().top === top
            ).length;
        });

    await expect(firstCategory).toBeVisible();
    await expect(cards.first()).toBeVisible();
    await expect(dropdown).toHaveCount(0);
    const before = await cardsInFirstRow();
    await page.screenshot({ path: testInfo.outputPath('rail-open.png') });

    // A title's own page has no dropdown to come back through: the rail
    // folds there too, and the pane's restore handle brings it back.
    const hide = rail.locator('[data-test-id="context-hide-categories"]');
    const restore = page.locator('[data-test-id="catalog-rail-restore"]');
    await cards.first().click();
    await expect(page.locator('app-portal-detail-shell h1')).toBeVisible();
    await expect(firstCategory).toBeVisible();
    await expect(restore).toHaveCount(0);
    await hide.click();
    await expect(panel).toHaveClass(FOLDED);
    await expect(restore).toBeFocused();
    await restore.click();
    await expect(panel).not.toHaveClass(FOLDED);
    await expect(restore).toHaveCount(0);
    await page.goBack();
    await expect(cards.first()).toBeVisible();
    await expect(restore).toHaveCount(0);

    // The chevron folds the rail; focus lands on the way back.
    await hide.click();
    await expect(panel).toHaveClass(FOLDED);
    await expect(dropdown).toBeFocused();
    await expect.poll(cardsInFirstRow).toBeGreaterThan(before);
    await page.screenshot({ path: testInfo.outputPath('rail-folded.png') });

    // The title lists the categories.
    await dropdown.click();
    const popover = page.locator('app-workspace-live-categories-popover');
    const category = popover.locator('.category-item').nth(2);
    const name = (await category.locator('.nav-item-label').innerText()).trim();
    await page.screenshot({ path: testInfo.outputPath('rail-popover.png') });
    await category.click();
    await expect(popover).toBeHidden();
    await expect(dropdown).toHaveText(new RegExp(name));

    // Kept across a reload, also in the series catalog.
    await page.reload();
    await expect(dropdown).toBeVisible();
    await expect(panel).toHaveClass(FOLDED);
    await page.goto(page.url().replace(/\/vod.*$/, '/series'));
    await expect(cards.first()).toBeVisible();
    await expect(panel).toHaveClass(FOLDED);

    // Cmd/Ctrl+B brings the rail back, and the popover's footer does too.
    await page.keyboard.press('Control+b');
    await expect(panel).not.toHaveClass(FOLDED);
    await expect(firstCategory).toBeVisible();
    await page.keyboard.press('Control+b');
    await expect(panel).toHaveClass(FOLDED);
    await dropdown.click();
    await page
        .locator('[data-test-id="live-categories-popover-show-panel"]')
        .click();
    await expect(panel).not.toHaveClass(FOLDED);
    await expect(dropdown).toHaveCount(0);
});

/**
 * A small desktop window (the 900px minimum) has no room for the rail
 * beside the posters: it starts folded there whatever is stored, a title's
 * page offers it from a handle in the corner, and a wide window goes back to the
 * stored choice.
 */
test('@xtream @web a small window folds the movie categories rail', async ({
    page,
    pwaMocks,
}, testInfo) => {
    await interceptPwaProviderRequests(page);
    await page.goto('/');
    await addXtreamPortal(page, 'Synthetic Small Window', pwaMocks);

    const rail = page.locator('app-workspace-shell-context-sidebar');
    const panel = rail.locator('aside.context-panel');
    const FOLDED = /context-panel--collapsed/;
    const dropdown = page.locator('[data-test-id="catalog-category-dropdown"]');
    const cards = page.locator('mat-card[data-catalog-focus-key]');
    const restore = page.locator('[data-test-id="catalog-rail-restore"]');
    const storedChoice = () =>
        page.evaluate(() => localStorage.getItem('catalog-categories-rail'));

    await expect(cards.first()).toBeVisible();
    await expect(panel).not.toHaveClass(FOLDED);

    await page.setViewportSize({ width: 900, height: 600 });
    await expect(panel).toHaveClass(FOLDED);
    await expect(dropdown).toBeVisible();
    expect(await storedChoice()).toBeNull();
    await page.screenshot({ path: testInfo.outputPath('small-folded.png') });

    // The header gives the search input the room of the page-name chip (and
    // of a category chip's section prefix).
    const header = page.locator('app-workspace-shell-header');
    const pageScope = header.locator(
        '.search-chip--scope:not(.search-chip--dismissible), .search-chip__section'
    );
    await expect(pageScope).not.toHaveCount(0);
    expect(
        await pageScope.evaluateAll((chips) =>
            chips.every((chip) => chip.getBoundingClientRect().width === 0)
        )
    ).toBe(true);
    const input = await header.locator('.search-field input').boundingBox();
    expect(input?.width ?? 0).toBeGreaterThanOrEqual(120);

    // The categories list may reach the window's bottom edge.
    await dropdown.click();
    const pane = page.locator('.workspace-live-categories-popover-pane');
    await expect(pane).toBeVisible();
    // The overlay keeps the limit on the pane's positioning box.
    await expect(pane.locator('..')).toHaveCSS('max-height', '584px');
    await page.keyboard.press('Escape');
    await expect(pane).toHaveCount(0);

    // A title's page has no dropdown: the pane's restore handle is the
    // way to the rail.
    await expect(restore).toHaveCount(0);
    await cards.first().click();
    await expect(page.locator('app-portal-detail-shell h1')).toBeVisible();
    await expect(panel).toHaveClass(FOLDED);
    await restore.click();
    await expect(panel).not.toHaveClass(FOLDED);
    await expect(rail.locator('.category-item').first()).toBeVisible();
    const box = await panel.boundingBox();
    expect(box?.width ?? 0).toBeLessThanOrEqual(900 * 0.36);
    await page.screenshot({ path: testInfo.outputPath('small-title.png') });

    // Asked for inside the small window only: nothing is stored, and the
    // next visit to it starts folded again.
    expect(await storedChoice()).toBeNull();
    await page.setViewportSize({ width: 1280, height: 800 });
    await expect(panel).not.toHaveClass(FOLDED);
    await page.setViewportSize({ width: 900, height: 600 });
    await expect(panel).toHaveClass(FOLDED);
});
