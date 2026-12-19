import { test, expect } from './fixtures';
import { configureMockProviderBackend } from './provider-target-route';
import {
    addXtreamPortal,
    DEFAULT_PASSWORD,
    DEFAULT_USERNAME,
    interceptXtreamRequests,
    MOCK_SERVER,
} from './xtream-series-playback.fixture';

test.use({ serviceWorkers: 'block' });

test('@pwa @xtream opens the first section while the other types still import', async ({
    page,
    request,
}, testInfo) => {
    await configureMockProviderBackend(page);
    await interceptXtreamRequests(page);

    // Hold the series catalog so the import stays on its last type.
    let releaseSeries: () => void = () => undefined;
    const seriesHeld = new Promise<void>((resolve) => {
        releaseSeries = resolve;
    });
    await page.route('**/localhost:3000/xtream**', async (route) => {
        const action = new URL(route.request().url()).searchParams.get(
            'action'
        );
        if (action === 'get_series') {
            await seriesHeld;
        }
        await route.fallback();
    });

    const api = `${MOCK_SERVER}/player_api.php?username=${DEFAULT_USERNAME}&password=${DEFAULT_PASSWORD}`;
    const liveCategories = (await (
        await request.get(`${api}&action=get_live_categories`)
    ).json()) as Array<{ category_id: string; category_name: string }>;
    const liveChannels = (await (
        await request.get(
            `${api}&action=get_live_streams&category_id=${liveCategories[0].category_id}`
        )
    ).json()) as Array<{ name: string }>;

    await page.goto('/');
    await addXtreamPortal(page);

    const indicator = page.locator('[data-test-id="catalog-sync-indicator"]');
    const overlay = page.locator('.workspace-loading-overlay');
    await expect(indicator).toBeVisible();
    // Movies are saved, so the section is usable although series still load.
    await expect(overlay).toHaveCount(0);
    await expect(page.locator('app-grid-list mat-card').first()).toBeVisible();

    await indicator.click();
    const panel = page.locator('[data-test-id="catalog-sync-panel"]');
    await expect(
        panel.locator('[data-test-id="catalog-sync-row-vod"]')
    ).toHaveAttribute('data-state', 'done');
    await expect(
        panel.locator('[data-test-id="catalog-sync-row-series"]')
    ).not.toHaveAttribute('data-state', 'done');
    await page.screenshot({
        path: testInfo.outputPath('catalog-sync-panel.png'),
    });
    await page.keyboard.press('Escape');
    await expect(panel).toHaveCount(0);

    // Live is saved too. Opening it during the import must show its own
    // channels, not rows of the section the import was started from.
    await page.getByRole('link', { name: /live tv/i }).click();
    await expect(page).toHaveURL(/\/live(?:[/?#]|$)/);
    await expect(overlay).toHaveCount(0);
    const liveCategory = liveCategories[0];
    await page
        .locator('.category-item')
        .filter({ hasText: liveCategory.category_name })
        .first()
        .click();
    await expect(
        page
            .locator('[data-test-id="channel-item"]')
            .filter({ hasText: liveChannels[0].name })
            .first()
    ).toBeVisible();
    await expect(indicator).toBeVisible();

    // The section that is still importing waits behind an overlay that
    // leaves the rail and header reachable.
    await page.getByRole('link', { name: /^series$/i }).click();
    await expect(page).toHaveURL(/\/series(?:[/?#]|$)/);
    await expect(overlay).toBeVisible();
    await expect(indicator).toBeVisible();
    await page.screenshot({
        path: testInfo.outputPath('catalog-sync-waiting-section.png'),
    });

    releaseSeries();
    await expect(overlay).toHaveCount(0);
    await expect(indicator).toHaveCount(0);
});
