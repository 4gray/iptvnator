import { join } from 'node:path';
import { expect, test } from './fixtures';
import { configureMockProviderBackend } from './provider-target-route';
import { openAddSourceForm } from './add-source-form';

/**
 * HLS with HEVC in MPEG-TS segments (#2601). Video.js would play the sound
 * under a black picture, so the view must continue in the hls.js engine.
 * Whether HEVC then decodes depends on the machine; without a decoder the
 * user has to see an error instead of a black picture.
 */
const stream = 'https://streams.example.test/hevc';

test.use({
    launchOptions: { args: ['--autoplay-policy=no-user-gesture-required'] },
    serviceWorkers: 'block',
});
test.skip(
    ({ browserName }) => browserName !== 'chromium',
    'Chromium media engines'
);

test('@web Video.js hands HLS with HEVC video to hls.js', async ({ page }) => {
    await configureMockProviderBackend(page);
    const headers = { 'Access-Control-Allow-Origin': '*' };
    await page.route(`${stream}/live.m3u8`, (route) =>
        route.fulfill({
            headers,
            contentType: 'application/vnd.apple.mpegurl',
            body: [
                '#EXTM3U',
                '#EXT-X-VERSION:3',
                '#EXT-X-TARGETDURATION:6',
                '#EXTINF:6,',
                `${stream}/segment.ts`,
                '#EXT-X-ENDLIST',
                '',
            ].join('\n'),
        })
    );
    await page.route(`${stream}/segment.ts`, (route) =>
        route.fulfill({
            headers,
            contentType: 'video/mp2t',
            path: join(
                __dirname,
                '../../xtream-mock-server/src/fixtures/hevc.mpegts'
            ),
        })
    );
    await page.goto('/');
    await page.locator('[data-test-id="header-add-source"]').click();
    const dialog = page.getByRole('dialog');
    await openAddSourceForm(dialog, 'text');
    await dialog
        .locator('textarea')
        .fill(`#EXTM3U\n#EXTINF:-1,Synthetic HEVC\n${stream}/live.m3u8`);
    await dialog
        .getByRole('button', { name: 'Add source', exact: true })
        .click();
    await page.locator('[data-test-id="channel-item"]').first().click();

    await expect(page.locator('app-html-video-player')).toBeAttached({
        timeout: 30_000,
    });
    await expect(page.locator('app-vjs-player')).toHaveCount(0);

    const hevcSupported = await page.evaluate(() =>
        MediaSource.isTypeSupported('video/mp4; codecs="hvc1.1.6.L30.B0"')
    );
    const banner = page.locator('[data-test-id="playback-diagnostic-banner"]');
    if (hevcSupported) {
        await expect
            .poll(() =>
                page
                    .locator('app-html-video-player video')
                    .evaluate((video: HTMLVideoElement) => video.videoWidth)
            )
            .toBe(160);
        await expect(banner).toBeHidden();
    } else {
        await expect(banner).toBeVisible();
    }
});
