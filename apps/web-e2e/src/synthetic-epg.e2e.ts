import { expect, test } from './fixtures';
import {
    addXtreamPortal,
    interceptXtreamRequests,
    MOCK_SERVER,
} from './xtream-series-playback.fixture';

test('@xtream @epg marketing guide renders varied durations and staggered current programmes', async ({
    page,
    request,
}) => {
    await request.post(
        `${MOCK_SERVER}/reset?username=marketing&password=marketing`
    );
    await page.goto('/');
    await interceptXtreamRequests(page);
    await page.route('**/live/**', (route) => route.abort());
    await addXtreamPortal(page, {
        name: 'Synthetic Guide',
        username: 'marketing',
        password: 'marketing',
    });
    await page.getByRole('link', { name: 'Live TV', exact: true }).click();
    await page
        .locator('.context-panel .category-item')
        .filter({ hasText: 'Newsroom' })
        .click();
    await page
        .locator('app-live-stream-layout [data-test-id="channel-item"]')
        .filter({ hasText: 'Aurora News' })
        .click();
    await page.locator('[data-test-id="xtream-epg-guide"]').click();
    const guide = page.locator('app-epg-guide');
    const grid = guide.getByRole('grid', { name: 'Programme guide' });
    await expect(grid).toBeVisible();
    await guide.locator('.guide-toolbar__scope').click();
    await page.getByRole('menuitemradio', { name: /All channels/ }).click();
    // The full guide is virtualized. Visit every page and check each channel,
    // including the last row, instead of counting only the mounted DOM nodes.
    const streams = await request.get(
        `${MOCK_SERVER}/player_api.php?username=marketing&password=marketing&action=get_live_streams`
    );
    expect(streams.ok()).toBe(true);
    const count: number = (await streams.json()).length;
    expect(count).toBeGreaterThanOrEqual(72);
    await expect(grid).toHaveAttribute('aria-rowcount', String(count));
    for (let first = 0; first < count; first += 8) {
        await grid.evaluate(
            (element, { first, count }) => {
                element.scrollTop = (element.scrollHeight / count) * first;
            },
            { first, count }
        );
        for (let row = first + 1; row <= Math.min(first + 8, count); row++) {
            await expect(
                grid.locator(
                    `[aria-rowindex="${row}"] .epg-guide-row__block.is-now`
                )
            ).toHaveCount(1);
        }
    }
    const geometry = await guide
        .locator('.epg-guide-row__block')
        .evaluateAll((blocks) =>
            blocks.map((block) => ({
                width: Math.round(
                    parseFloat((block as HTMLElement).style.width)
                ),
                left: Math.round(parseFloat((block as HTMLElement).style.left)),
                current: block.classList.contains('is-now'),
            }))
        );
    expect(new Set(geometry.map((block) => block.width)).size).toBeGreaterThan(
        3
    );
    expect(
        new Set(
            geometry.filter((block) => block.current).map((block) => block.left)
        ).size
    ).toBeGreaterThan(1);
});
