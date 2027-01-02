import { expect, test } from './pwa-mock.fixture';
import {
    addXtreamPortal,
    interceptPwaProviderRequests,
} from './sources-pwa.helpers';

/**
 * A window too short for every rail link: the source's tools (and the Labs
 * pages, when on) move into a "More" menu instead of scrolling out of
 * sight, and the settings link stays at the bottom.
 */
test.use({ viewport: { width: 1000, height: 800 } });

test('@xtream @web a short window moves rail links into a More menu', async ({
    page,
    pwaMocks,
}, testInfo) => {
    await interceptPwaProviderRequests(page);
    await page.goto('/');
    await addXtreamPortal(page, 'Synthetic Short Window', pwaMocks);

    const rail = page.locator('app-workspace-shell-rail');
    const tools = rail.locator(
        'a.portal-rail-link[href$="/recently-added"], a.portal-rail-link[href*="/xtreams/"][href$="/search"]'
    );
    const more = rail.locator('[data-test-id="rail-overflow"]');
    const settings = rail.locator(
        '.rail-footer a[href$="/workspace/settings"]'
    );
    await expect(tools).toHaveCount(2);
    await expect(more).toHaveCount(0);

    await page.setViewportSize({ width: 1000, height: 460 });
    await expect(more).toBeVisible();
    await expect(tools).toHaveCount(0);
    await expect(settings).toBeInViewport({ ratio: 1 });
    await page.screenshot({ path: testInfo.outputPath('rail-short.png') });

    // The menu lists what left the rail, and marks its trigger while one
    // of those pages is open.
    await more.click();
    const menu = page.locator('.mat-mdc-menu-panel');
    await expect(menu.locator('a[mat-menu-item]')).toHaveCount(2);
    await page.screenshot({ path: testInfo.outputPath('rail-menu.png') });
    await menu.locator('a[href$="/recently-added"]').click();
    await expect(page).toHaveURL(/\/recently-added/);
    await expect(more).toHaveClass(/is-active/);

    // A taller window takes the links back.
    await page.setViewportSize({ width: 1000, height: 800 });
    await expect(more).toHaveCount(0);
    await expect(tools).toHaveCount(2);

    // Around the height where the links stop fitting the rail settles on
    // one answer: the tools group returns with a divider and gaps, which
    // once made it leave again on every render.
    const renderLoops: string[] = [];
    page.on('console', (message) => {
        if (message.type() === 'error' && message.text().includes('NG0103')) {
            renderLoops.push(message.text());
        }
    });
    let edge = 800;
    while (edge > 300 && (await more.count()) === 0) {
        edge -= 8;
        await page.setViewportSize({ width: 1000, height: edge });
        await page.waitForTimeout(60);
    }
    for (let height = edge + 24; height >= edge - 8; height--) {
        await page.setViewportSize({ width: 1000, height });
        await page.waitForTimeout(80);
        const samples: number[] = [];
        for (let sample = 0; sample < 4; sample++) {
            samples.push(await tools.count());
            await page.waitForTimeout(25);
        }
        expect(new Set(samples).size, `height ${height}`).toBe(1);
        expect(
            await rail.evaluate(
                (element) =>
                    element.firstElementChild!.scrollHeight -
                    element.firstElementChild!.clientHeight
            ),
            `height ${height}`
        ).toBeLessThanOrEqual(0);
    }
    expect(renderLoops).toEqual([]);
});
