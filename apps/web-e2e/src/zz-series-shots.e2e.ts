import { expect, test } from './fixtures';
import {
    addXtreamPortal,
    interceptXtreamRequests,
    MOCK_SERVER,
} from './xtream-series-playback.fixture';
import { applyUiTheme } from './ui-consistency.fixture';
import { configureMockProviderBackend } from './provider-target-route';
import {
    addStalkerPortal,
    EMBEDDED_SERIES_MAC,
    interceptStalkerRequests,
} from './stalker-portal.fixture';
import {
    findEmbeddedSeriesItem,
    openEmbeddedSeriesItem,
} from './stalker-embedded-series.fixture';

test.use({ serviceWorkers: 'block' });
const OUT = process.env['SHOT_DIR'] ?? '/tmp/shots';

test('xtream series shot', async ({ page, request }) => {
    test.setTimeout(120_000);
    await page.route('https://**', (route) => route.abort());
    await configureMockProviderBackend(page);
    await interceptXtreamRequests(page);
    await page.setViewportSize({ width: 1280, height: 800 });
    const q = 'username=user1&password=pass1';
    const categories = await (
        await request.get(`${MOCK_SERVER}/player_api.php?${q}&action=get_series_categories`)
    ).json();
    const category = categories[0];
    const items = await (
        await request.get(`${MOCK_SERVER}/player_api.php?${q}&action=get_series&category_id=${category.category_id}`)
    ).json();
    await page.goto('/');
    await addXtreamPortal(page);
    await applyUiTheme(page, true);
    await page.goto(page.url().replace(/\/vod.*$/, '/series'));
    await page.locator('.context-panel .category-item').filter({ hasText: category.category_name }).first().click();
    await page.locator('app-grid-list mat-card').filter({ hasText: items[0].name }).first().click();
    await expect(page.getByTestId('series-quick-start')).toBeVisible({ timeout: 15_000 });
    await page.waitForTimeout(1500);
    await page.screenshot({ path: `${OUT}/series-xtream.png` });
    const tags = await page.locator('.details__tags').first().innerText();
    console.log('XTREAM TAGS:', JSON.stringify(tags));
});

test('stalker series shot', async ({ page, request }) => {
    test.setTimeout(120_000);
    await configureMockProviderBackend(page);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/');
    await interceptStalkerRequests(page);
    const { embeddedItem, episodeCount } = await findEmbeddedSeriesItem(request);
    await addStalkerPortal(page, { name: 'Series Shot Portal', mac: EMBEDDED_SERIES_MAC });
    await applyUiTheme(page, true);
    await openEmbeddedSeriesItem(page, embeddedItem.name, episodeCount);
    await page.waitForTimeout(1500);
    await page.screenshot({ path: `${OUT}/series-stalker.png` });
    const tags = await page.locator('.details__tags').first().innerText();
    console.log('STALKER TAGS:', JSON.stringify(tags));
});
