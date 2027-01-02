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
