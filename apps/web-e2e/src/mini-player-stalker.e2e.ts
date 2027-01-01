import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { configureMockProviderBackend } from './provider-target-route';
import {
    addStalkerPortal,
    interceptStalkerRequests,
    MOCK_SERVER,
} from './stalker-portal.fixture';
import {
    selectWebPlayer,
    expectMiniPlayerEnabled,
} from './xtream-series-playback.fixture';

const miniPlayer = '[data-test-id="mini-player"]';
const inlineVideo = 'app-portal-inline-player app-web-player-view video';

test.use({ serviceWorkers: 'block' });

function currentTime(page: Page, selector: string): Promise<number> {
    return page
        .locator(selector)
        .evaluate((video: HTMLVideoElement) => video.currentTime);
}

test.describe('@stalker mini player', () => {
    test.beforeEach(async ({ page, request }, testInfo) => {
        test.setTimeout(120_000);
        // One portal per worker slot: a reset must not reach a parallel test.
        const slot = testInfo.parallelIndex.toString(16).padStart(2, '0');
        const mac = `00:1A:79:AF:11:${slot.toUpperCase()}`;
        const ministra = testInfo.tags.includes('@ministra');
        if (!ministra) {
            await request.post(
                `${MOCK_SERVER}/reset?macAddress=${encodeURIComponent(mac)}`
            );
        }
        await configureMockProviderBackend(page);
        await interceptStalkerRequests(page);
        const mediaUrl = `${MOCK_SERVER}/stream/tv-video.webm`;
        let issue = 0;
        await page.route('**/stalker?**', async (route) => {
            const params = new URL(route.request().url()).searchParams;
            if (params.get('action') !== 'create_link') return route.fallback();
            return route.fulfill({
                json: {
                    payload: { js: { cmd: `${mediaUrl}?issue=${++issue}` } },
                },
            });
        });
        // The stateless paged Ministra fixture supplies seasons, episodes
        // and files. Only the catalog rows need non-numeric portal IDs.
        if (ministra) {
            await page.route('**/stalker?**', (route) => {
                const params = new URL(route.request().url()).searchParams;
                if (
                    params.get('action') !== 'get_ordered_list' ||
                    params.get('type') !== 'vod' ||
                    params.has('movie_id')
                )
                    return route.fallback();
                const data = [
                    { id: '30:1', name: 'Coastal Signals', is_series: 1 },
                    { id: 'show-a', name: 'Northern Lights', is_series: 1 },
                    { id: 'film-a', name: 'Quiet Waters' },
                ].map((row) => ({
                    ...row,
                    category_id: '2001',
                    cmd: '/media/30.mpg',
                }));
                return route.fulfill({
                    json: {
                        payload: { js: { data, total_items: data.length } },
                    },
                });
            });
        }
        await selectWebPlayer(page, 'HTML5 video player');
        await expectMiniPlayerEnabled(page, true);
        await page.goto('/');
        await addStalkerPortal(page, {
            name: 'Mini player portal',
            mac: ministra ? '00:1A:79:18:44:02' : mac,
        });
    });

    async function leaveForDashboard(page: Page) {
        const detailUrl = page.url();
        const original = await page
            .locator(inlineVideo)
            .evaluate((video: HTMLVideoElement) => video.currentSrc);
        await page.locator('a[href="/workspace/dashboard"]').first().click();
        await page.waitForURL(/\/workspace\/dashboard/);
        const mini = page.locator(miniPlayer);
        await expect(mini).toBeVisible();
        await expect
            .poll(() => currentTime(page, `${miniPlayer} video`))
            .toBeGreaterThan(13);

        if (original.includes('issue=')) {
            const fresh = await mini
                .locator('video')
                .evaluate((video: HTMLVideoElement) => video.currentSrc);
            expect(fresh).not.toBe(original);
        }
        return { detailUrl, mini };
    }

    async function advanceInMiniPlayer(page: Page): Promise<void> {
        const mini = page.locator(miniPlayer);
        await mini.hover();
        await mini.locator('[data-test-id="mini-player-next"]').click();
        await expect
            .poll(() => currentTime(page, `${miniPlayer} video`))
            .toBeLessThan(10);
        await expect
            .poll(() => currentTime(page, `${miniPlayer} video`))
            .toBeGreaterThan(0.5);
    }

    async function leaveAndReturn(page: Page, advance = false): Promise<void> {
        const { detailUrl, mini } = await leaveForDashboard(page);
        if (advance) await advanceInMiniPlayer(page);
        await mini.hover();
        await mini.locator('[data-test-id="mini-player-expand"]').click();
        await page.waitForURL(detailUrl);
        await expect(page.locator(inlineVideo)).toBeVisible();
        // The page plays now, so the window is gone.
        await expect(mini).toHaveCount(0);
        await expect
            .poll(() => currentTime(page, inlineVideo))
            .toBeGreaterThan(advance ? 0.5 : 13);
    }

    async function playFrom12(page: Page): Promise<void> {
        const video = page.locator(inlineVideo);
        await expect
            .poll(() => currentTime(page, inlineVideo))
            .toBeGreaterThan(0.5);
        await video.evaluate((element: HTMLVideoElement) => {
            element.currentTime = 12;
            return element.play();
        });
        await expect
            .poll(() => currentTime(page, inlineVideo))
            .toBeGreaterThan(12.5);
    }

    test('returns to the episode of a series and plays it on its page', async ({
        page,
    }) => {
        await page.goto(page.url().replace(/\/vod.*$/, '/series'));
        const categories = page.locator('.category-item');
        await expect(categories.first()).toBeVisible({ timeout: 10_000 });
        await categories.nth(1).click();
        await page.locator('app-grid-list mat-card').first().click();
        const episodes = page.locator('.episode-item');
        await episodes.nth(2).locator('.episode-item__target').click();
        await playFrom12(page);

        await leaveAndReturn(page);

        // The very episode the window was playing, not the first one.
        await expect(episodes.nth(2)).toContainClass('episode-item--playing');
    });

    test('returns to a movie and continues it on its page', async ({
        page,
    }) => {
        const categories = page.locator('.category-item');
        await expect(categories.first()).toBeVisible({ timeout: 10_000 });
        await categories.nth(1).click();
        await page.locator('app-grid-list mat-card').first().click();
        await page.getByRole('button', { name: 'Play', exact: true }).click();
        await playFrom12(page);

        await leaveAndReturn(page);
    });

    async function openInFavorites(page: Page) {
        // The category heading may still be present while the detail loads.
        const detail = page.locator('app-stalker-series-view');
        const detailTitle = detail.getByRole('heading', { level: 1 });
        const addFavorite = detail.getByRole('button', {
            name: 'Add to favorites',
        });
        await expect(addFavorite).toBeEnabled();
        await expect(detailTitle).toBeVisible();
        const title = await detailTitle.innerText();
        await addFavorite.click();
        await expect(
            page.getByRole('button', { name: 'Remove from favorites' })
        ).toBeVisible({ timeout: 10_000 });

        await page.goto(page.url().replace(/\/(series|vod).*$/, '/favorites'));
        await page
            .getByRole('main')
            .getByRole('button', { name: title, exact: true })
            .click();
        await expect(detailTitle).toHaveText(title);
    }

    async function playSeason20(page: Page) {
        await page.locator('.season-tabs__dropdown').click();
        await page
            .locator('.season-tabs__menu-item')
            .filter({ hasText: 'Season 20' })
            .click();
        const episode = page.locator('.episode-item').nth(1);
        await episode.locator('.episode-item__target').click();
        await playFrom12(page);
        return episode;
    }

    test.describe('regular series with a text ID', () => {
        test.beforeEach(async ({ page }) => {
            const show = {
                id: 'show-a',
                name: 'Quiet Waters',
                category_id: '2001',
                cmd: '/media/30.mpg',
            };
            const seasons = Array.from({ length: 20 }, (_, i) => ({
                id: String(300 + i),
                name: `Season ${i + 1}`,
                cmd: `/media/file_${301 + i}.mpg`,
                series: ['1', '2', '3'],
            }));
            await page.route('**/stalker?**', (route) => {
                const params = new URL(route.request().url()).searchParams;
                if (
                    params.get('type') !== 'series' ||
                    params.get('action') !== 'get_ordered_list'
                )
                    return route.fallback();
                const data = params.has('movie_id') ? seasons : [show];
                return route.fulfill({
                    json: {
                        payload: { js: { data, total_items: data.length } },
                    },
                });
            });
            await page.goto(page.url().replace(/\/vod.*$/, '/series'));
            await page.locator('.category-item').nth(1).click();
            await page.locator('app-grid-list mat-card').first().click();
            await playSeason20(page);
        });

        for (const advance of [false, true]) {
            const action = advance ? 'after Next' : 'without changing episodes';
            test(`returns to season 20 ${action}`, async ({ page }) => {
                await leaveAndReturn(page, advance);
                await expect(
                    page.locator('.season-tabs__dropdown')
                ).toContainText('Season 20');
                await expect(
                    page.locator('.episode-item').nth(advance ? 2 : 1)
                ).toContainClass('episode-item--playing');
            });
        }

        test('cancels the return when closed while seasons load', async ({
            page,
        }) => {
            const { detailUrl, mini } = await leaveForDashboard(page);
            let release!: () => void;
            const held = new Promise<void>((resolve) => (release = resolve));
            let loading = false;
            let starts = 0;
            await page.route('**/stalker?**', async (route) => {
                const params = new URL(route.request().url()).searchParams;
                if (params.get('action') === 'create_link') starts++;
                if (
                    params.get('action') === 'get_ordered_list' &&
                    params.get('movie_id') === 'show-a'
                ) {
                    loading = true;
                    await held;
                }
                return route.fallback();
            });
            try {
                await mini.hover();
                await mini
                    .locator('[data-test-id="mini-player-expand"]')
                    .click();
                await page.waitForURL(detailUrl);
                await expect.poll(() => loading).toBe(true);
                await mini.hover();
                await mini
                    .locator('[data-test-id="mini-player-close"]')
                    .click();
                await expect(mini).toHaveCount(0);
            } finally {
                release();
            }
            // Wait for the returned page to render the response and accept input.
            await expect(page.locator('.episode-item')).toHaveCount(3);
            await page.locator('.season-tabs__dropdown').click();
            await expect(page.locator('.season-tabs__menu-item')).toHaveCount(
                20
            );
            await expect(page.locator(inlineVideo)).toHaveCount(0);
            expect(starts).toBe(0);
        });
    });

    test('@ministra returns to the selected season of a series with a composite ID', async ({
        page,
    }) => {
        await page
            .getByRole('button', { name: /^Coastal Signals( |$)/ })
            .click();
        const episode = await playSeason20(page);

        await leaveAndReturn(page);

        await expect(episode).toContainClass('episode-item--playing');
        await expect(page.locator('.season-tabs__dropdown')).toContainText(
            'Season 20'
        );
    });

    test('@ministra returns to an episode from Favorites with a text series ID', async ({
        page,
    }) => {
        await page
            .getByRole('button', { name: /^Northern Lights( |$)/ })
            .click();
        await openInFavorites(page);
        const episode = page.locator('.episode-item').nth(1);
        await episode.locator('.episode-item__target').click();
        await playFrom12(page);

        await leaveAndReturn(page);

        await expect(episode).toContainClass('episode-item--playing');
    });

    test('@ministra returns to a movie with a text ID', async ({ page }) => {
        await page.getByRole('button', { name: /^Quiet Waters( |$)/ }).click();
        await page.getByRole('button', { name: 'Play', exact: true }).click();
        await playFrom12(page);

        await leaveAndReturn(page);
        await expect(page.locator(inlineVideo)).toHaveJSProperty(
            'paused',
            false
        );
    });

    test('plays the episode again in Favorites, where the detail opens in place', async ({
        page,
    }) => {
        await page.goto(page.url().replace(/\/vod.*$/, '/series'));
        const categories = page.locator('.category-item');
        await expect(categories.first()).toBeVisible({ timeout: 10_000 });
        await categories.nth(1).click();
        await page.locator('app-grid-list mat-card').first().click();
        await openInFavorites(page);
        const episodes = page.locator('.episode-item');
        await episodes.nth(1).locator('.episode-item__target').click();
        await playFrom12(page);

        await leaveAndReturn(page);

        await expect(episodes.nth(1)).toContainClass('episode-item--playing');
    });

    test('moves to the mini player when Back closes the series over its list', async ({
        page,
    }) => {
        await page.goto(page.url().replace(/\/vod.*$/, '/series'));
        const categories = page.locator('.category-item');
        await expect(categories.first()).toBeVisible({ timeout: 10_000 });
        await categories.nth(1).click();
        const cards = page.locator('app-grid-list mat-card');
        await cards.first().click();
        const episodes = page.locator('.episode-item');
        await episodes.nth(1).locator('.episode-item__target').click();
        await playFrom12(page);

        // Back closes the detail in place: the list of the same category.
        await page.locator('[data-test-id="workspace-header-back"]').click();
        await expect(cards.first()).toBeVisible();
        const mini = page.locator(miniPlayer);
        await expect(mini).toBeVisible();
        await expect
            .poll(() => currentTime(page, `${miniPlayer} video`))
            .toBeGreaterThan(13);

        // Still on that page: the title opens again and plays there.
        await mini.click({ position: { x: 160, y: 90 } });
        await expect(page.locator(inlineVideo)).toBeVisible();
        await expect(mini).toHaveCount(0);
        await expect(episodes.nth(1)).toContainClass('episode-item--playing');
        await expect
            .poll(() => currentTime(page, inlineVideo))
            .toBeGreaterThan(13);
    });

    test('plays the next episode of a series in the window', async ({
        page,
    }) => {
        await page.goto(page.url().replace(/\/vod.*$/, '/series'));
        const categories = page.locator('.category-item');
        await expect(categories.first()).toBeVisible({ timeout: 10_000 });
        await categories.nth(1).click();
        await page.locator('app-grid-list mat-card').first().click();
        const episodes = page.locator('.episode-item');
        await episodes.nth(1).locator('.episode-item__target').click();
        await playFrom12(page);
        const detailUrl = page.url();

        await page.locator('a[href="/workspace/dashboard"]').first().click();
        await page.waitForURL(/\/workspace\/dashboard/);
        const mini = page.locator(miniPlayer);
        await expect(mini).toBeVisible();
        await expect
            .poll(() => currentTime(page, `${miniPlayer} video`))
            .toBeGreaterThan(13);

        // The next episode starts from its beginning.
        await advanceInMiniPlayer(page);

        await mini.click({ position: { x: 160, y: 90 } });
        await page.waitForURL(detailUrl);
        await expect(mini).toHaveCount(0);
        await expect(episodes.nth(2)).toContainClass('episode-item--playing');
    });
});
