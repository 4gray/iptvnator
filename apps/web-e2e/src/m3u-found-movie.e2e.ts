import type { Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { openAddSourceForm } from './add-source-form';
import { setSwitch } from './e2e-helpers';
import { expect, test } from './fixtures';
import { selectWebPlayer } from './xtream-series-playback.fixture';

/**
 * A film delivered as an HLS playlist has a URL no different from a live
 * channel's. It starts as live and turns into VOD once the player knows its
 * length; a real live playlist, even with a long archive window, stays live.
 */
const HOST = 'https://m3u-found-movie.example';
const segment = readFileSync(
    join(__dirname, '../../xtream-mock-server/src/fixtures/live.mpegts')
);

test.use({
    launchOptions: { args: ['--autoplay-policy=no-user-gesture-required'] },
    serviceWorkers: 'block',
});

function mediaPlaylist(finished: boolean): string {
    return [
        '#EXTM3U',
        '#EXT-X-VERSION:3',
        '#EXT-X-TARGETDURATION:6',
        '#EXT-X-MEDIA-SEQUENCE:0',
        ...Array.from(
            { length: 125 },
            (_, index) =>
                `#EXT-X-DISCONTINUITY\n#EXTINF:6,\n${HOST}/segment-${index}.ts`
        ),
        ...(finished ? ['#EXT-X-ENDLIST'] : []),
    ].join('\n');
}

async function serveStreams(page: Page): Promise<void> {
    await page.route(`${HOST}/**`, (route) => {
        const { pathname } = new URL(route.request().url());
        return route.fulfill(
            pathname.endsWith('.m3u8')
                ? {
                      contentType: 'application/vnd.apple.mpegurl',
                      body: mediaPlaylist(pathname.startsWith('/film')),
                  }
                : { contentType: 'video/mp2t', body: segment }
        );
    });
    await page.route('https://api.themoviedb.org/**', (route) =>
        route.fulfill({ json: { results: [] } })
    );
}

async function importPlaylist(page: Page): Promise<void> {
    await page.goto('/');
    await page.locator('[data-test-id="header-add-source"]').click();
    const dialog = page.getByRole('dialog');
    await openAddSourceForm(dialog, 'text');
    await dialog
        .locator('textarea')
        .fill(
            [
                '#EXTM3U',
                '#EXTINF:-1,Synthetic Film',
                `${HOST}/film.ism/.m3u8`,
                '#EXTINF:-1,Synthetic News',
                `${HOST}/news/index.m3u8`,
            ].join('\n')
        );
    await dialog
        .getByRole('button', { name: 'Add source', exact: true })
        .click();
    await page.waitForURL(/\/workspace\/playlists\/.+\/all$/);
}

const row = (page: Page, name: string) =>
    page.locator('[data-test-id="channel-item"]').filter({ hasText: name });

for (const player of [
    'HTML5 video player',
    'Video.js player',
    'ArtPlayer',
] as const) {
    test(`@web @m3u a film behind a channel-like URL can be seeked (${player})`, async ({
        page,
    }) => {
        test.setTimeout(90_000);
        await serveStreams(page);
        // Video.js is the default; there is nothing to save for it.
        if (player !== 'Video.js player') {
            await selectWebPlayer(page, player);
        }
        await importPlaylist(page);
        const view = page.locator('app-web-player-view');
        const video = view.locator('video');
        const live = view.getByLabel('Live stream', { exact: true });
        const slider = view.getByRole('slider', {
            name: 'Playback position',
            exact: true,
        });

        await row(page, 'Synthetic News').click();
        await expect
            .poll(() =>
                video.evaluate((el: HTMLVideoElement) => el.currentTime)
            )
            .toBeGreaterThan(1.5);
        await expect(live).toBeVisible();
        await expect(slider).toHaveCount(0);

        await row(page, 'Synthetic Film').click();
        await expect(slider).toHaveCount(1);
        await expect(live).toHaveCount(0);
        await view.hover();
        await expect(slider).toBeEnabled();
        await slider.focus();
        await slider.press('End');
        await expect
            .poll(() =>
                video.evaluate((el: HTMLVideoElement) => el.currentTime)
            )
            .toBeGreaterThan(600);

        await row(page, 'Synthetic News').click();
        await expect(live).toBeVisible();
        await expect(slider).toHaveCount(0);
    });
}

test('@web @m3u @tmdb a found film opens the movie page', async ({ page }) => {
    await serveStreams(page);
    await selectWebPlayer(page, 'HTML5 video player');
    await page.goto('/workspace/settings/tmdb');
    await setSwitch(
        page.locator('[data-test-id="tmdb-enabled"] [role="switch"]'),
        true
    );
    await page.locator('[data-test-id="tmdb-api-key"]').fill('e2e-key');
    const save = page.getByRole('button', { name: 'Save changes' });
    await save.click();
    await expect(save).toBeHidden();
    await importPlaylist(page);
    const movie = page.locator('app-m3u-vod-detail');

    await row(page, 'Synthetic Film').click();
    await expect(movie).toBeVisible();
    await expect(
        movie.getByRole('slider', { name: 'Playback position', exact: true })
    ).toHaveCount(1);

    await row(page, 'Synthetic News').click();
    await expect(movie).toHaveCount(0);
});
