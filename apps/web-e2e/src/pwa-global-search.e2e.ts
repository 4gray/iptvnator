import { expect, test } from './pwa-mock.fixture';
import {
    addXtreamPortal,
    interceptPwaProviderRequests,
} from './sources-pwa.helpers';

test.use({ serviceWorkers: 'block' });

test('@web @pwa @xtream the browser searches every Xtream source from one page', async ({
    page,
    pwaMocks,
}) => {
    test.setTimeout(120_000);
    await interceptPwaProviderRequests(page);
    await page.goto('/');
    await addXtreamPortal(page, 'Search Source One', pwaMocks);
    await addXtreamPortal(page, 'Search Source Two', pwaMocks);

    const cards = page.locator('app-grid-list mat-card');
    await expect(cards.first()).toBeVisible();
    const title = (await cards.first().locator('.title').innerText()).trim();

    // Leaving a source drops its catalog from memory: only the second one,
    // still open, can be searched without a download.
    await page.locator('a[href="/workspace/search"]').first().click();
    await expect(page).toHaveURL(/\/workspace\/search/);
    await page
        .locator('app-workspace-shell-header input[type="search"]')
        .fill(title);

    const results = page.locator('app-search-results');
    await expect(
        results.locator('.playlist-title', { hasText: 'Search Source Two' })
    ).toBeVisible();
    const firstSource = results.locator('.playlist-title', {
        hasText: 'Search Source One',
    });
    await expect(firstSource).toHaveCount(0);

    const loadMore = page.locator(
        '[data-test-id="global-search-load-sources"]'
    );
    await expect(loadMore).toContainText('(1)');
    await loadMore.click();
    await expect(firstSource).toBeVisible();
    await expect(loadMore).toBeHidden();

    await results
        .locator('app-content-card', { hasText: title })
        .first()
        .click();
    await expect(page).toHaveURL(/\/workspace\/xtreams\/[^/]+\/vod\//);
    await expect(page.getByRole('heading', { name: title })).toBeVisible();
});

test('@web @pwa @mobile the search filters fold into two menus on a phone', async ({
    page,
    pwaMocks,
}) => {
    await interceptPwaProviderRequests(page);
    await page.goto('/');
    await addXtreamPortal(page, 'Search Source One', pwaMocks);
    await page.locator('a[href="/workspace/search"]').first().click();

    const results = page.locator('app-search-results');
    await expect(results.getByRole('checkbox')).toHaveCount(5);
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(results.getByRole('checkbox')).toHaveCount(0);

    const types = page.locator('[data-test-id="search-filter-types"]');
    await expect(types).toContainText('All types');
    const title = await results
        .getByRole('heading', { level: 1 })
        .boundingBox();
    const button = await types.boundingBox();
    expect(Math.abs((title?.y ?? 0) - (button?.y ?? 0))).toBeLessThan(24);

    await types.click();
    await page.getByRole('menuitemcheckbox', { name: 'Live TV' }).click();
    await page.keyboard.press('Escape');
    await expect(types).toContainText('Movies, Series');

    await page.locator('[data-test-id="search-filter-options"]').click();
    await expect(
        page.getByRole('menuitemcheckbox', { name: 'Group results by source' })
    ).toHaveAttribute('aria-checked', 'true');
});
