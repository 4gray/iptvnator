import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import {
    addLiveFormatPortal,
    expectLiveFormatPlaying,
    liveChannels,
    observeLiveFormatMedia,
} from './xtream-live-format.fixture';
import {
    addXtreamPortal,
    interceptXtreamRequests,
    MOCK_SERVER,
    playFirstSeriesEpisode,
    rewriteSeriesEpisodesToMp4,
    routeEpisodeClip,
    routeMovieClip,
    selectWebPlayer,
    expectMiniPlayerEnabled,
} from './xtream-series-playback.fixture';
import { openAddSourceForm } from './add-source-form';

const miniPlayer = '[data-test-id="mini-player"]';

/** Leaves the page through the app's own navigation, as a user would. */
async function openDashboard(page: Page): Promise<void> {
    await page.locator('a[href="/workspace/dashboard"]').first().click();
    await page.waitForURL(/\/workspace\/dashboard/);
}

function currentTime(page: Page, selector: string): Promise<number> {
    return page
        .locator(`${selector} video`)
        .evaluate((video: HTMLVideoElement) => video.currentTime);
}

async function resizeFromTopLeft(page: Page): Promise<void> {
    const mini = page.locator(miniPlayer);
    const bounds = () =>
        mini.evaluate((el) => {
            const { width, right, bottom } = el.getBoundingClientRect();
            return { width, right, bottom };
        });
    const before = await bounds();
    const grip = mini.locator('[data-floating-window-resize="top-left"]');
    await grip.hover();
    const { x, y } = await grip.evaluate((el) => {
        const rect = el.getBoundingClientRect();
        return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    });
    await page.mouse.down();
    await page.mouse.move(x - 48, y - 27, { steps: 4 });
    await page.mouse.up();
    await expect
        .poll(async () => (await bounds()).width)
        .toBeGreaterThan(before.width);
    const after = await bounds();
    expect(after.right).toBeCloseTo(before.right, 0);
    expect(after.bottom).toBeCloseTo(before.bottom, 0);
}

test.describe('@xtream mini player', () => {
    test.beforeEach(async ({ page, request }) => {
        test.setTimeout(90_000);
        await request.post(
            `${MOCK_SERVER}/reset?username=user1&password=pass1`
        );
        await page.goto('/');
        await interceptXtreamRequests(page);
        await routeEpisodeClip(page);
        await rewriteSeriesEpisodesToMp4(page);
        await selectWebPlayer(page, 'HTML5 video player');
        await expectMiniPlayerEnabled(page, true);
    });

    for (const [player, engine] of [
        ['HTML5 video player', 'app-html-video-player'],
        ['Video.js player', 'app-vjs-player'],
        ['ArtPlayer', 'app-art-player'],
    ]) {
        test(`minimizes with ${player} only while playing`, async ({
            page,
            request,
        }) => {
            if (player !== 'HTML5 video player')
                await selectWebPlayer(page, player);
            const { playerView } = await playFirstSeriesEpisode(page, request);
            const detail = page.url();
            const controls = playerView.locator('app-player-controls');
            const minimize = playerView.locator(
                '[data-test-id="player-minimize"]'
            );
            await expect
                .poll(() =>
                    currentTime(page, `app-portal-inline-player ${engine}`)
                )
                .toBeGreaterThan(0.5);
            await playerView.hover();
            await expect(minimize).toBeEnabled();

            await controls
                .getByRole('button', { name: 'Pause', exact: true })
                .click();
            await expect(minimize).toBeDisabled();
            await page.keyboard.press('i');
            await expect(page).toHaveURL(detail);
            await expect(page.locator(miniPlayer)).toHaveCount(0);

            await controls
                .getByRole('button', { name: 'Play', exact: true })
                .click();
            await expect(minimize).toBeEnabled();
            await minimize.click();
            await expect
                .poll(() => currentTime(page, `${miniPlayer} ${engine}`))
                .toBeGreaterThan(0.5);
            await expect(
                page.locator(`${miniPlayer} ${engine} video`)
            ).toHaveJSProperty('paused', false);
        });
    }

    test('carries the working TS stream over without retrying the rejected HLS manifest', async ({
        page,
        browserName,
    }) => {
        test.skip(browserName !== 'chromium', 'Chromium media engines');
        await page.goto('/');
        const media = observeLiveFormatMedia(page);
        const rejected = () => media.filter(({ status }) => status === 403);
        await addLiveFormatPortal(page);
        await liveChannels(page).nth(1).click();
        await expectLiveFormatPlaying(page, 'html5');
        const failures = rejected();
        expect(failures).toContainEqual({ file: '10001.m3u8', status: 403 });
        await openDashboard(page);
        await expect
            .poll(() => currentTime(page, miniPlayer), { timeout: 50000 })
            .toBeGreaterThan(0.5);
        expect(rejected()).toEqual(failures);
    });

    test('keeps an episode playing on other pages and returns to it', async ({
        page,
        request,
    }) => {
        const { video } = await playFirstSeriesEpisode(page, request);
        const detailUrl = page.url();
        await video.evaluate((element: HTMLVideoElement) => {
            element.currentTime = 12;
            return element.play();
        });
        await expect
            .poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime))
            .toBeGreaterThan(12.5);

        await openDashboard(page);

        const mini = page.locator(miniPlayer);
        await expect(mini).toBeVisible();
        // Same second, not the beginning, and it keeps going.
        await expect
            .poll(() => currentTime(page, miniPlayer))
            .toBeGreaterThan(13);
        expect(
            await mini
                .locator('video')
                .evaluate((v: HTMLVideoElement) => v.paused)
        ).toBe(false);

        await resizeFromTopLeft(page);

        // A plain click on the picture leads back, like the button does.
        await mini.click({ position: { x: 160, y: 90 } });

        await page.waitForURL(detailUrl);
        const inline = 'app-portal-inline-player app-web-player-view';
        await expect(page.locator(`${inline} video`)).toBeVisible();
        await expect(mini).toHaveCount(0);
        await expect.poll(() => currentTime(page, inline)).toBeGreaterThan(13);
    });

    test('closes at the end of an episode when autoplay is off', async ({
        page,
        request,
    }) => {
        const autoplay = page.locator(
            '[data-setting-id="series-autoplay"] [role="switch"]'
        );
        await expect(autoplay).toBeChecked();
        await autoplay.click();
        const save = page.locator('[data-test-id="save-settings"]');
        await save.click();
        await expect(save).toBeHidden();
        await playFirstSeriesEpisode(page, request);
        await expect
            .poll(() => currentTime(page, 'app-portal-inline-player'))
            .toBeGreaterThan(0.5);
        await openDashboard(page);
        const mini = page.locator(miniPlayer);
        await expect
            .poll(() => currentTime(page, miniPlayer))
            .toBeGreaterThan(0.5);
        await mini.hover();
        await expect(
            mini.locator('[data-test-id="mini-player-next"]')
        ).toBeVisible();
        await mini.locator('video').evaluate((video: HTMLVideoElement) => {
            video.currentTime = video.duration - 0.4;
        });
        await expect(mini).toHaveCount(0);
    });

    test('plays the next episode in the window, on request and at the end', async ({
        page,
        request,
    }) => {
        const { video } = await playFirstSeriesEpisode(page, request);
        await expect
            .poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime))
            .toBeGreaterThan(0.5);
        const detailUrl = page.url();
        await openDashboard(page);
        const mini = page.locator(miniPlayer);
        await expect(mini).toBeVisible();
        const miniVideo = mini.locator('video');
        const source = () =>
            miniVideo.evaluate((v: HTMLVideoElement) => v.currentSrc);
        const first = await source();

        await mini.hover();
        await mini.locator('[data-test-id="mini-player-next"]').click();
        await expect.poll(source).not.toBe(first);
        const second = await source();
        await expect
            .poll(() => currentTime(page, miniPlayer))
            .toBeGreaterThan(0.5);

        // The end of an episode starts the one after it.
        await miniVideo.evaluate((v: HTMLVideoElement) => {
            v.currentTime = Math.max(0, v.duration - 0.3);
            return v.play();
        });
        await expect.poll(source).not.toBe(second);
        await expect
            .poll(() => currentTime(page, miniPlayer))
            .toBeGreaterThan(0.5);

        // Back on the page, the third episode is the one that plays.
        await mini.click({ position: { x: 160, y: 90 } });
        await page.waitForURL(detailUrl);
        await expect(mini).toHaveCount(0);
        await expect(page.locator('.episode-item').nth(2)).toContainClass(
            'episode-item--playing'
        );
    });

    test('the I key minimises a playing episode and brings it back', async ({
        page,
        request,
    }) => {
        const { video } = await playFirstSeriesEpisode(page, request);
        await expect
            .poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime))
            .toBeGreaterThan(0.5);
        const detailUrl = page.url();

        await page.keyboard.press('i');
        const mini = page.locator(miniPlayer);
        await expect(mini).toBeVisible();
        expect(page.url()).not.toBe(detailUrl);
        await expect
            .poll(() => currentTime(page, miniPlayer))
            .toBeGreaterThan(0.5);

        await page.keyboard.press('i');
        await page.waitForURL(detailUrl);
        await expect(mini).toHaveCount(0);
        await expect(
            page.locator('app-portal-inline-player app-web-player-view video')
        ).toBeVisible();
    });

    test('closes on request and stays closed when disabled in Playback', async ({
        page,
        request,
    }) => {
        const { video } = await playFirstSeriesEpisode(page, request);
        await expect
            .poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime))
            .toBeGreaterThan(0.5);
        const detailUrl = page.url();
        await openDashboard(page);
        const mini = page.locator(miniPlayer);
        await expect(mini).toBeVisible();
        await mini.hover();
        await mini.locator('[data-test-id="mini-player-close"]').click();
        await expect(mini).toHaveCount(0);

        // A paused player is not carried along.
        await page.goBack();
        await page.waitForURL(detailUrl);
        await page.locator('.episode-item').first().click();
        const inlineVideo = page.locator(
            'app-portal-inline-player app-web-player-view video'
        );
        await expect
            .poll(() =>
                inlineVideo.evaluate((v: HTMLVideoElement) => v.currentTime)
            )
            .toBeGreaterThan(0.5);
        await inlineVideo.evaluate((v: HTMLVideoElement) => v.pause());
        await openDashboard(page);
        await expect(mini).toHaveCount(0);

        // Turning the mini player off persists across page loads.
        await page.goto('/workspace/settings/playback');
        await page
            .getByRole('switch', { name: 'Mini player', exact: true })
            .click();
        const save = page.locator('[data-test-id="save-settings"]');
        await save.click();
        await expect(save).toBeHidden();
        await page.reload();
        await expectMiniPlayerEnabled(page, false);
        await page.goto(detailUrl);
        await page.locator('.episode-item').first().click();
        await expect
            .poll(() =>
                inlineVideo.evaluate((v: HTMLVideoElement) => v.currentTime)
            )
            .toBeGreaterThan(0.5);
        await openDashboard(page);
        await expect(mini).toHaveCount(0);
    });

    test('continues a movie on its page from the second it reached', async ({
        page,
    }) => {
        await routeMovieClip(page);
        await page.goto('/');
        await addXtreamPortal(page);
        await page.locator('.context-panel .category-item').nth(1).click();
        await page.locator('app-grid-list mat-card').first().click();
        await page.waitForURL(/\/vod\/[^/]+\/[^/]+$/);
        const movieUrl = page.url();
        await page.locator('[data-testid="vod-primary-action"]').click();
        const inline = 'app-portal-inline-player app-web-player-view';
        await page
            .locator(`${inline} video`)
            .evaluate((element: HTMLVideoElement) => {
                element.currentTime = 10;
                return element.play();
            });
        await expect.poll(() => currentTime(page, inline)).toBeGreaterThan(11);

        await openDashboard(page);
        const mini = page.locator(miniPlayer);
        await expect
            .poll(() => currentTime(page, miniPlayer))
            .toBeGreaterThan(12);
        await expect(mini.getByRole('progressbar')).toBeVisible();

        await mini.hover();
        await mini.locator('[data-test-id="mini-player-expand"]').click();
        await page.waitForURL(movieUrl);
        await expect(mini).toHaveCount(0);
        await expect.poll(() => currentTime(page, inline)).toBeGreaterThan(12);
    });

    test('opens when the header Back leaves a playing movie', async ({
        page,
    }) => {
        await routeMovieClip(page);
        await page.goto('/');
        await addXtreamPortal(page);
        await page.locator('.context-panel .category-item').nth(1).click();
        await page.locator('app-grid-list mat-card').first().click();
        await page.waitForURL(/\/vod\/[^/]+\/[^/]+$/);
        const movieUrl = page.url();
        await page.locator('[data-testid="vod-primary-action"]').click();
        const inline = 'app-portal-inline-player app-web-player-view';
        await page
            .locator(`${inline} video`)
            .evaluate((element: HTMLVideoElement) => {
                element.currentTime = 10;
                return element.play();
            });
        await expect.poll(() => currentTime(page, inline)).toBeGreaterThan(11);

        await page.locator('[data-test-id="workspace-header-back"]').click();
        await page.waitForURL(/\/vod\/[^/]+$/);
        const mini = page.locator(miniPlayer);
        await expect
            .poll(() => currentTime(page, miniPlayer))
            .toBeGreaterThan(11);

        await mini.hover();
        await mini.locator('[data-test-id="mini-player-expand"]').click();
        await page.waitForURL(movieUrl);
        await expect(mini).toHaveCount(0);
        await expect.poll(() => currentTime(page, inline)).toBeGreaterThan(11);
    });

    test('returns a live channel to its own category', async ({ page }) => {
        // A local HLS stream of the mock's clip stands in for the channel.
        const segment = readFileSync(
            join(__dirname, '../../xtream-mock-server/src/fixtures/live.mpegts')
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
                          headers: { 'content-type': 'video/mp2t' },
                          body: segment,
                      })
                    : route.fulfill({
                          headers: {
                              'content-type': 'application/vnd.apple.mpegurl',
                          },
                          body: playlist,
                      })
        );
        await page.goto('/');
        await addXtreamPortal(page);
        await page.goto(page.url().replace(/\/vod.*$/, '/live'));
        await page.locator('.context-panel .category-item').nth(1).click();
        const rows = page.locator(
            'app-live-stream-layout #live-channels [data-test-id="channel-item"]'
        );
        await rows.nth(1).click();
        const pageVideo = 'app-live-stream-layout app-web-player-view';
        await expect
            .poll(() => currentTime(page, pageVideo))
            .toBeGreaterThan(1);
        const liveUrl = page.url();

        await openDashboard(page);
        const mini = page.locator(miniPlayer);
        const title = mini.locator('.mini-player__top span');
        await expect(title).not.toBeEmpty();
        const name = await title.innerText();
        await expect
            .poll(() => currentTime(page, miniPlayer))
            .toBeGreaterThan(1);
        // Live has no timeline to show.
        await expect(mini.getByRole('progressbar')).toHaveCount(0);

        await mini.press('Enter');
        await page.waitForURL(liveUrl);
        await expect
            .poll(() => currentTime(page, pageVideo))
            .toBeGreaterThan(1);
        await expect(mini).toHaveCount(0);
        await expect(
            page.locator('#live-channels [data-test-id="channel-item"].active')
        ).toContainText(name);
    });
});

test('@m3u mini player returns to the correct row of a shared URL and yields to radio', async ({
    page,
}) => {
    test.setTimeout(90_000);
    const host = 'https://mini-player-fixture.test';
    const movie = readFileSync(
        join(__dirname, 'fixtures/playback/episode.webm')
    );
    const radio = readFileSync(
        join(__dirname, 'fixtures/playback/episode-languages.webm')
    );
    await page.route(`${host}/**`, async (route) => {
        const audio = route.request().url().endsWith('/radio.webm');
        const clip = audio ? radio : movie;
        const range = /^bytes=(\d+)-(\d*)$/.exec(
            route.request().headers()['range'] ?? ''
        );
        const start = range ? Number(range[1]) : 0;
        const end = range?.[2] ? Number(range[2]) : clip.length - 1;
        await route.fulfill({
            status: range ? 206 : 200,
            headers: {
                'content-type': audio ? 'audio/webm' : 'video/webm',
                'accept-ranges': 'bytes',
                'content-length': String(end - start + 1),
                ...(range
                    ? {
                          'content-range': `bytes ${start}-${end}/${clip.length}`,
                      }
                    : {}),
            },
            body: clip.subarray(start, end + 1),
        });
    });
    await page.goto('/');
    await selectWebPlayer(page, 'HTML5 video player');
    await expectMiniPlayerEnabled(page, true);

    await page.goto('/');
    await page.locator('[data-test-id="header-add-source"]').click();
    const dialog = page.getByRole('dialog');
    await openAddSourceForm(dialog, 'text');
    await dialog
        .getByLabel('Insert m3u(8) playlist as text')
        .fill(
            [
                '#EXTM3U',
                '#EXTINF:-1 group-title="Movies",First Film (2020)',
                `${host}/movie.mp4`,
                '#EXTINF:-1 group-title="Movies",Second Film (2021)',
                `${host}/movie.mp4`,
                '#EXTINF:-1 radio="true" group-title="Radio",Synthetic Radio',
                `${host}/radio.webm`,
            ].join('\n')
        );
    await Promise.all([
        page.waitForURL(/\/workspace\/playlists\/.+\/all$/),
        dialog.getByRole('button', { name: 'Add source', exact: true }).click(),
    ]);
    const entry = page
        .locator('[data-test-id="channel-item"]')
        .filter({ hasText: 'Second Film (2021)' });
    await entry.click();
    const pageVideo = 'app-video-player app-web-player-view';
    await expect.poll(() => currentTime(page, pageVideo)).toBeGreaterThan(1);
    await page
        .locator(`${pageVideo} video`)
        .evaluate((element: HTMLVideoElement) => {
            element.currentTime = 6;
            return element.play();
        });
    await expect.poll(() => currentTime(page, pageVideo)).toBeGreaterThan(7);
    const playlistUrl = page.url();

    await openDashboard(page);
    const mini = page.locator(miniPlayer);
    await expect(mini).toContainText('Second Film (2021)');
    await expect.poll(() => currentTime(page, miniPlayer)).toBeGreaterThan(8);

    await mini.hover();
    await mini.locator('[data-test-id="mini-player-expand"]').click();
    await page.waitForURL(playlistUrl);
    await expect(mini).toHaveCount(0);
    // An M3U movie keeps no position: the window's second comes back.
    await expect.poll(() => currentTime(page, pageVideo)).toBeGreaterThan(8);
    await expect(entry).toHaveClass(/active/);

    // Two rows share this URL. Check the actual title that resumed.
    await openDashboard(page);
    await expect(mini).toContainText('Second Film (2021)');
    await page.goBack();
    await page.waitForURL(playlistUrl);
    const station = page
        .locator('[data-test-id="channel-item"]')
        .filter({ hasText: 'Synthetic Radio' });
    await expect(station).toBeVisible();
    await expect(mini).toBeVisible();
    await station.click();
    await expect(mini).toHaveCount(0);
    await expect
        .poll(() =>
            page
                .locator('app-audio-player audio')
                .evaluate((el: HTMLAudioElement) => el.currentTime)
        )
        .toBeGreaterThan(0);
});
