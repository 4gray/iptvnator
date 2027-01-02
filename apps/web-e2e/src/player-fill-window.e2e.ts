import type { Locator, Page } from '@playwright/test';
import { expect, test } from './fixtures';
import {
    importPlaylist,
    selectPlayer,
    serveClip,
    startClip,
} from './player-settings-panel.fixture';
import {
    addLiveFormatPortal,
    configureLiveFormat,
    expectLiveFormatPlaying,
    liveChannels,
} from './xtream-live-format.fixture';
import {
    interceptXtreamRequests,
    MOCK_SERVER,
    playFirstSeriesEpisode,
    rewriteSeriesEpisodesToMp4,
    routeEpisodeClip,
    selectWebPlayer,
} from './xtream-series-playback.fixture';

/**
 * "Fill window": the player covers the app window without OS fullscreen, on
 * the live layout and on a movie/series detail page (#1525).
 */
test.use({ serviceWorkers: 'block' });
test.skip(
    ({ browserName }) => browserName !== 'chromium',
    'Uses the Chromium playback fixture'
);

const button = (view: Locator) =>
    view.locator('[data-test-id="player-fill-window"]');

async function expectFillsWindow(page: Page, view: Locator): Promise<void> {
    const size = page.viewportSize();
    await expect
        .poll(() => view.boundingBox())
        .toEqual({ x: 0, y: 0, width: size?.width, height: size?.height });
    // Nothing of the page is painted above the picture, corners included.
    expect(
        await view.evaluate((el) =>
            [
                [4, 4],
                [innerWidth - 4, 4],
                [4, innerHeight - 4],
                [innerWidth - 4, innerHeight - 4],
            ].every(([x, y]) => el.contains(document.elementFromPoint(x, y)))
        )
    ).toBe(true);
    expect(await page.evaluate(() => document.fullscreenElement)).toBeNull();
}

test('live playback fills the window and returns to the page', async ({
    page,
}) => {
    await serveClip(page);
    await selectPlayer(page, 'HTML5 video player');
    await importPlaylist(page);
    const { view, video } = await startClip(page);
    const before = await view.boundingBox();

    await button(view).click();
    await expectFillsWindow(page, view);

    // The tooltip under the resting mouse does not take the first Escape.
    await page.mouse.move(640, 300);
    await button(view).hover();
    await expect(page.locator('.mat-mdc-tooltip')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect.poll(() => view.boundingBox()).toEqual(before);
    await button(view).click();
    await expectFillsWindow(page, view);

    // Menus open above the picture, and Escape closes them first.
    await view
        .locator('[data-test-id="player-controls-settings-button"]')
        .click();
    const panel = view.locator('app-player-settings-panel');
    await expect(panel).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(panel).toHaveCount(0);
    await expectFillsWindow(page, view);

    await page.keyboard.press('Escape');
    await expect.poll(() => view.boundingBox()).toEqual(before);

    await page.keyboard.press('t');
    await expectFillsWindow(page, view);

    // Fullscreen takes over, and leaving it returns to the page.
    await page.keyboard.press('f');
    await expect
        .poll(() => page.evaluate(() => document.fullscreenElement?.tagName))
        .toBe('APP-WEB-PLAYER-VIEW');
    await page.keyboard.press('f');
    await expect.poll(() => view.boundingBox()).toEqual(before);
    await expect(video).toBeVisible();
});

test('@xtream the programme guide stays closed while the player fills the window', async ({
    page,
}) => {
    test.setTimeout(90_000);
    await page.goto('/');
    await interceptXtreamRequests(page);
    await configureLiveFormat(page, 'html5', 'ts');
    await addLiveFormatPortal(page);
    await liveChannels(page).first().click();
    await expectLiveFormatPlaying(page, 'html5');
    const view = page.locator('app-web-player-view');
    await view.hover();
    await button(view).click();
    await expectFillsWindow(page, view);

    // It would open underneath and reduce the player to a docked thumbnail.
    await page.keyboard.press('g');
    await expect(button(view)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('app-epg-guide')).toHaveCount(0);

    await page.keyboard.press('g');
    await expect(page.locator('app-epg-guide')).toBeVisible();
});

test('@xtream a series keeps filling the window across episodes', async ({
    page,
    request,
}) => {
    await request.post(`${MOCK_SERVER}/reset?username=user1&password=pass1`);
    await page.goto('/');
    await interceptXtreamRequests(page);
    await routeEpisodeClip(page);
    await rewriteSeriesEpisodesToMp4(page);
    await selectWebPlayer(page, 'HTML5 video player');
    const { playerView, video } = await playFirstSeriesEpisode(page, request);
    const time = () => video.evaluate((el: HTMLVideoElement) => el.currentTime);
    await expect.poll(time).toBeGreaterThan(0);

    const source = await video.evaluate((el: HTMLVideoElement) => el.src);
    const position = await time();
    await playerView.hover();
    await button(playerView).click();
    await expectFillsWindow(page, playerView);
    // The running stream is kept, not reopened.
    await expect(video).toHaveJSProperty('src', source);
    expect(await time()).toBeGreaterThanOrEqual(position);

    const title = playerView.locator(
        '[data-test-id="player-controls-media-title"]'
    );
    await expect(title).toContainText('S01E01');
    await playerView
        .locator('[data-test-id="player-controls-next-episode"]')
        .click();
    await expect(title).toContainText('S01E02', { timeout: 15_000 });
    await expectFillsWindow(page, playerView);

    // Up next first, then the window, and the player itself stays open.
    await expect(
        playerView.locator('[data-test-id="player-controls-up-next"]')
    ).toBeVisible();
    await page.keyboard.press('Escape');
    await expectFillsWindow(page, playerView);
    await page.keyboard.press('Escape');
    await expect(title).toHaveCount(0);
    await expect(playerView).toBeVisible();
});
