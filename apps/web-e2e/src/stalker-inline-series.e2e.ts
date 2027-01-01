import type { Page } from '@playwright/test';
import { configureMockProviderBackend } from './provider-target-route';
import { expect, test } from './fixtures';
import {
    addStalkerPortal,
    interceptStalkerRequests,
    MOCK_SERVER,
} from './stalker-portal.fixture';

const INLINE_SERIES_MAC = '00:1A:79:00:00:0D';
const INLINE_SERIES_TITLE = 'Scalar Marker Series';

test.use({ serviceWorkers: 'block' });

test.beforeEach(async ({ page, request }) => {
    await request.post(
        `${MOCK_SERVER}/reset?macAddress=${encodeURIComponent(INLINE_SERIES_MAC)}`
    );
    await configureMockProviderBackend(page);
    await page.goto('/');
    await interceptStalkerRequests(page);
});

test('@stalker scalar series flag opens episodes from Movies and Favorites', async ({
    page,
    request,
}) => {
    const listResponse = await request.get(
        `${MOCK_SERVER}/stalker?action=get_ordered_list&type=vod&category=2001&p=1&macAddress=${INLINE_SERIES_MAC}&JsHttpRequest=1-xml`
    );
    const listBody = await listResponse.json();
    const scalarItem = listBody.payload.js.data.find(
        (item: { series?: unknown }) => item.series === 1
    );
    expect(scalarItem).toMatchObject({
        name: INLINE_SERIES_TITLE,
        is_series: 0,
    });

    await addStalkerPortal(page, {
        name: 'Inline Series Portal',
        mac: INLINE_SERIES_MAC,
    });
    const categories = page.locator('.category-item');
    await expect(categories.first()).toBeVisible({ timeout: 10_000 });
    await categories.nth(1).click();
    await page.getByText(INLINE_SERIES_TITLE, { exact: true }).first().click();

    await expectInlineSeriesEpisodes(page);
    await page.getByRole('button', { name: 'Add to favorites' }).click();
    await expect(
        page.getByRole('button', { name: 'Remove from favorites' })
    ).toBeVisible({ timeout: 10_000 });

    const favoritesUrl = new URL(page.url());
    favoritesUrl.pathname = favoritesUrl.pathname.replace(
        /\/vod.*$/,
        '/favorites'
    );
    favoritesUrl.search = '';
    await page.goto(favoritesUrl.toString());
    await page.getByText(INLINE_SERIES_TITLE, { exact: true }).first().click();

    await expectInlineSeriesEpisodes(page);
});

async function expectInlineSeriesEpisodes(page: Page): Promise<void> {
    await expect(
        page.getByRole('tab', { name: 'Season 1', exact: true })
    ).toBeVisible({ timeout: 10_000 });
    await expect(
        page.getByRole('tab', { name: 'Season 3', exact: true })
    ).toBeVisible({ timeout: 10_000 });
    await expect(
        page.getByRole('heading', { name: 'Episode 1', exact: true })
    ).toBeVisible({ timeout: 10_000 });
    await expect(page.locator('.episode-item')).toHaveCount(3);
}
