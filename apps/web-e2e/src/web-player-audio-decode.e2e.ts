import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { openAddSourceForm } from './add-source-form';

/**
 * Silent-audio notice of the web players (offline fixtures, no network).
 *
 * `vp9-eac3.mkv` plays as picture without sound in Chromium, which has no
 * E-AC-3 decoder; `vp9-opus.mkv` is the same picture with decodable audio.
 * Regenerate both with `fixtures/audio-codecs/generate-fixture.mjs`.
 */
const FIXTURE_DIR = join(__dirname, 'fixtures/audio-codecs');
const FIXTURE_HOST = 'https://audio-codecs.example.test';
const NOTICE = /No audio is being decoded/;

const PLAYLIST = [
    '#EXTM3U',
    '#EXTINF:-1 tvg-id="eac3" group-title="Audio",Dolby Audio Movie',
    `${FIXTURE_HOST}/vp9-eac3.mkv`,
    '#EXTINF:-1 tvg-id="opus" group-title="Audio",Opus Audio Movie',
    `${FIXTURE_HOST}/vp9-opus.mkv`,
].join('\n');

// The inline player starts playback programmatically; the bundled Chromium
// blocks play() before a user gesture without this flag. The service worker
// would bypass route interception, so the fixture host must be served here.
test.use({
    launchOptions: {
        args: ['--autoplay-policy=no-user-gesture-required'],
    },
    serviceWorkers: 'block',
});

test.skip(
    ({ browserName }) => browserName !== 'chromium',
    'Decode counters are Chromium-only'
);

const ANDROID_SHELL = '@android-shell';

test.beforeEach(async ({ page }, testInfo) => {
    if (testInfo.tags.includes(ANDROID_SHELL)) {
        // The Android app exposes this bridge to the same web bundle.
        await page.addInitScript(() => {
            const shell = window as unknown as {
                TvShell: { postMessage(message: string): void };
                iptvnatorAndroidPlaybackEnabled: boolean;
                postedToShell: string[];
            };
            shell.postedToShell = [];
            shell.iptvnatorAndroidPlaybackEnabled = true;
            shell.TvShell = {
                postMessage: (message) => shell.postedToShell.push(message),
            };
        });
    }
    await page.addInitScript(() => {
        const play = HTMLMediaElement.prototype.play;
        HTMLMediaElement.prototype.play = function () {
            // Muted elements still decode audio, so the counters stay valid
            // without the host's audio-output clock.
            this.muted = true;
            return play.call(this);
        };
    });
    await serveFixtures(page);
    await importPlaylist(page);
});

async function serveFixtures(page: Page): Promise<void> {
    await page.route(`${FIXTURE_HOST}/**`, async (route) => {
        const name = new URL(route.request().url()).pathname.slice(1);
        let body: Buffer;
        try {
            body = readFileSync(join(FIXTURE_DIR, name));
        } catch {
            await route.fulfill({ status: 404, body: 'not found' });
            return;
        }
        const headers = {
            'Content-Type': 'video/x-matroska',
            'Accept-Ranges': 'bytes',
        };
        const range = /bytes=(\d+)-(\d+)?/.exec(
            route.request().headers()['range'] ?? ''
        );
        if (!range) {
            await route.fulfill({ status: 200, headers, body });
            return;
        }
        const start = Number(range[1]);
        const end = range[2] ? Number(range[2]) : body.length - 1;
        await route.fulfill({
            status: 206,
            headers: {
                ...headers,
                'Content-Range': `bytes ${start}-${end}/${body.length}`,
            },
            body: body.subarray(start, end + 1),
        });
    });
}

async function importPlaylist(page: Page): Promise<void> {
    await page.goto('/');
    await page.locator('[data-test-id="header-add-source"]').click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await openAddSourceForm(dialog, 'text');
    await dialog.locator('textarea').fill(PLAYLIST);
    await Promise.all([
        page.waitForURL(/\/workspace\/playlists\/.+\/all$/),
        dialog.getByRole('button', { name: 'Add source', exact: true }).click(),
    ]);
    await expect(page.getByText('2 channels')).toBeVisible();
}

/** Waits until the inline video has played past `seconds`. */
async function playPast(page: Page, seconds: number): Promise<void> {
    const video = page.locator('app-web-player-view video').first();
    await expect(video).toBeVisible({ timeout: 15_000 });
    await expect
        .poll(
            () =>
                video.evaluate(
                    (element: HTMLVideoElement) => element.currentTime
                ),
            { timeout: 25_000 }
        )
        .toBeGreaterThan(seconds);
}

test('@web @m3u silent E-AC-3 playback tells the user why there is no sound', async ({
    page,
}) => {
    await page.getByText('1. Dolby Audio Movie').click();

    await expect(page.getByText(NOTICE)).toBeVisible({ timeout: 25_000 });
    // The notice explains silence; it does not stop or replace playback.
    await expect(
        page.locator('[data-test-id="playback-diagnostic-banner"]')
    ).toBeHidden();
    const video = page.locator('app-web-player-view video').first();
    await expect(video).toHaveJSProperty('paused', false);
});

test('@web @m3u playback with decodable audio shows no silent-audio notice', async ({
    page,
}) => {
    await page.getByText('2. Opus Audio Movie').click();

    // Past four seconds of played time plus one sample interval, the notice
    // would already have been shown for silent audio.
    await playPast(page, 6.5);
    const decodedAudioBytes = await page
        .locator('app-web-player-view video')
        .first()
        .evaluate(
            (element) =>
                (element as { webkitAudioDecodedByteCount?: number })
                    .webkitAudioDecodedByteCount ?? 0
        );
    expect(decodedAudioBytes).toBeGreaterThan(0);
    await expect(page.getByText(NOTICE)).toBeHidden();
});

test(
    '@web @m3u silent playback in the Android app offers the built-in player',
    { tag: ANDROID_SHELL },
    async ({ page }) => {
        await page.getByText('1. Dolby Audio Movie').click();

        await expect(page.getByText(/The built-in player can/)).toBeVisible({
            timeout: 25_000,
        });
        await page
            .getByRole('button', { name: 'Open in built-in player' })
            .click();

        // The page reports the stream to the shell before the click too, so
        // only the built-in player's own command counts.
        await expect
            .poll(() =>
                page.evaluate(() =>
                    (
                        window as unknown as { postedToShell: string[] }
                    ).postedToShell
                        .map((message) => JSON.parse(message) as unknown[])
                        .filter(([command]) => command === 'playNative')
                        .map(
                            ([, , request]) =>
                                new URL((request as { url: string }).url)
                                    .pathname
                        )
                )
            )
            .toEqual(['/vp9-eac3.mkv']);
    }
);
