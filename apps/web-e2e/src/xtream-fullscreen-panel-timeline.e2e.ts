import { expect, test } from './fixtures';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
    MOCK_SERVER,
    addXtreamPortal,
    interceptXtreamRequests,
    selectWebPlayer,
} from './xtream-series-playback.fixture';

/**
 * The fullscreen channel panel switches between the channel list and a
 * programme timeline. The timeline reads the same short-EPG previews the
 * list uses, for the rows on screen, and remembers the choice.
 */
test('@xtream @epg the fullscreen channel panel shows a programme timeline', async ({
    page,
}) => {
    await page.route('https://**', (route) => route.abort());
    // Synthetic logos become a flat one-pixel tile; no real network is used.
    const logo = Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGPQtgoFAAFOALvvDzCqAAAAAElFTkSuQmCC',
        'base64'
    );
    await page.route('**/picsum.photos/**', (route) =>
        route.fulfill({ contentType: 'image/png', body: logo })
    );
    await interceptXtreamRequests(page);
    // A local HLS stream of a synthetic clip keeps playback alive, so
    // fullscreen survives while the panel is open.
    const segment = readFileSync(
        join(
            __dirname,
            '../../xtream-mock-server/src/fixtures/live.mpegts'
        )
    );
    const playlist = [
        '#EXTM3U',
        '#EXT-X-VERSION:3',
        '#EXT-X-TARGETDURATION:7',
        '#EXT-X-MEDIA-SEQUENCE:0',
        ...Array.from({ length: 40 }, () => '#EXTINF:6.0,\nsegment.ts'),
        '#EXT-X-ENDLIST',
    ].join('\n');
    await page.route(
        (url) =>
            url.origin === MOCK_SERVER && url.pathname.startsWith('/live/'),
        (route) =>
            route.request().url().endsWith('.ts')
                ? route.fulfill({
                      status: 200,
                      headers: { 'content-type': 'video/mp2t' },
                      body: segment,
                  })
                : route.fulfill({
                      status: 200,
                      headers: {
                          'content-type': 'application/vnd.apple.mpegurl',
                      },
                      body: playlist,
                  })
    );
    await page.goto('/');
    await selectWebPlayer(page, 'HTML5 video player');
    await page.goto('/');
    await addXtreamPortal(page, { name: 'Panel Timeline Portal' });
    await page.goto(page.url().replace(/\/vod.*$/, '/live'));

    await page.locator('.context-panel .category-item').nth(1).click();
    const rows = page.locator(
        'app-live-stream-layout #live-channels [data-test-id="channel-item"]'
    );
    await expect(rows.first()).toBeVisible({ timeout: 15_000 });
    await rows.first().click();

    const playerView = page.locator('app-web-player-view');
    await expect(playerView).toBeVisible();
    await playerView.hover();
    await playerView.getByRole('button', { name: 'Enter fullscreen' }).click();
    await expect(
        playerView.getByRole('button', { name: 'Exit fullscreen' })
    ).toBeVisible();

    await page.keyboard.press('c');
    const panel = page.locator('[data-test-id="fullscreen-channel-panel"]');
    await expect(panel).toHaveAttribute('aria-hidden', 'false');
    await expect(
        panel.locator('[data-test-id="channel-item"]').first()
    ).toBeVisible();

    const toggle = panel.locator(
        '[data-test-id="fullscreen-channel-panel-view-toggle"]'
    );
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
    await expect(panel).toHaveClass(/fullscreen-channel-panel--wide/);

    const timeline = panel.locator('[data-test-id="epg-panel-timeline"]');
    await expect(timeline).toBeVisible();
    await expect(timeline.locator('app-epg-guide-row').first()).toBeVisible();
    await expect(
        timeline.locator('.epg-guide-row__block.is-now').first()
    ).toBeVisible({ timeout: 15_000 });
    await expect(timeline.locator('app-epg-guide-row.is-active')).toHaveCount(
        1
    );

    // Kept with the test output for design review.
    await page.screenshot({
        path: test.info().outputPath('fullscreen-panel-timeline.png'),
    });

    // Space on another channel's programme switches to it and closes the
    // panel, like Enter does.
    const other = timeline.locator('[data-panel-row="1"]');
    await expect(other).not.toHaveClass(/is-active/);
    await other.locator('.epg-guide-row__card').first().focus();
    await page.keyboard.press('Space');
    await expect(panel).toHaveAttribute('aria-hidden', 'true');
    await page.keyboard.press('c');
    await expect(panel).toHaveAttribute('aria-hidden', 'false');
    await expect(other).toHaveClass(/is-active/);

    // Back to the list; the choice sticks for the next panel.
    await toggle.click();
    await expect(
        panel.locator('[data-test-id="channel-item"]').first()
    ).toBeVisible();
    await expect(timeline).toHaveCount(0);
    expect(
        await page.evaluate(() =>
            localStorage.getItem('fullscreen-channel-panel:view')
        )
    ).toBe('list');
});
