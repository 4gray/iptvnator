import { test, expect } from './fixtures';
import { configureMockProviderBackend } from './provider-target-route';
import {
    addXtreamPortal,
    interceptXtreamRequests,
} from './xtream-series-playback.fixture';

test.use({ serviceWorkers: 'block' });

test('@pwa @xtream opens the first section while the other types still import', async ({
    page,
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

    // The section that is still importing waits behind an overlay that
    // leaves the rail and header reachable.
    await page.goto(page.url().replace(/\/vod(?:\/.*)?$/, '/series'));
    await expect(overlay).toBeVisible();
    await expect(indicator).toBeVisible();
    await page.screenshot({
        path: testInfo.outputPath('catalog-sync-waiting-section.png'),
    });

    releaseSeries();
    await expect(overlay).toHaveCount(0);
    await expect(indicator).toHaveCount(0);
});
