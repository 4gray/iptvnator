import { expect, test } from './fixtures';
import {
    addXtreamPortal,
    interceptXtreamRequests,
    MOCK_SERVER,
} from './xtream-series-playback.fixture';

test('@xtream series genre bar counts provider genres and filters the grid', async ({
    page,
    request,
}) => {
    await request.post(
        `${MOCK_SERVER}/reset?username=marketing&password=marketing`
    );
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/');
    await interceptXtreamRequests(page);
    await addXtreamPortal(page, {
        name: 'Synthetic Genres',
        username: 'marketing',
        password: 'marketing',
    });
    await page.getByRole('link', { name: 'Series', exact: true }).click();

    const bar = page.locator('app-catalog-genre-bar');
    const all = bar.getByTestId('genre-chip-all');
    await expect(all).toHaveAttribute('aria-pressed', 'true');
    const cards = page.locator('app-grid-list mat-card');
    // Both catalogs have genre chips. Wait for a series before reading counts.
    const series = cards.filter({ hasText: 'Skyline Sentinels' });
    await expect(series).toBeVisible();
    const total = await page.locator('.category-subtitle').textContent();

    const drama = bar.getByTestId('genre-chip-drama');
    await expect(drama).toBeVisible();
    const dramaCount = Number(
        await drama.locator('.genre-chip__count').textContent()
    );
    expect(dramaCount).toBeGreaterThan(0);

    await drama.click();
    await expect(drama).toHaveAttribute('aria-pressed', 'true');
    await expect(cards).toHaveCount(dramaCount);
    await expect(series).toBeVisible();
    await expect(page.locator('.category-subtitle')).not.toHaveText(
        total ?? ''
    );
    await expect(page.locator('.category-subtitle')).toContainText(
        String(dramaCount)
    );

    // Choosing the selected genre again shows every series
    await drama.click();
    await expect(all).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('.category-subtitle')).toHaveText(total ?? '');
});
