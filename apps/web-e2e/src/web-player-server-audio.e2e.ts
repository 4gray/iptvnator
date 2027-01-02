import { spawnSync } from 'node:child_process';
import { createReadStream } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { openAddSourceForm } from './add-source-form';

/**
 * The "Sound converted on the server" lab, end to end: a live MPEG-TS channel
 * with AC-3 sound plays silently, the notice offers "Turn on sound", and the
 * backend's FFmpeg relay brings decodable sound.
 *
 * The backend reads the provider itself, so the channel is served by a real
 * local server, not by route interception. The spec needs FFmpeg on the
 * machine and H.264 in the browser; it skips itself where either is missing.
 * Regenerate `h264-ac3.mpegts` with `fixtures/audio-codecs/generate-fixture.mjs`.
 */
const FIXTURE = join(__dirname, 'fixtures/audio-codecs/h264-ac3.mpegts');
const WEB_BACKEND_URL = `http://localhost:${process.env['WEB_BACKEND_PORT'] ?? '3333'}`;
const HAS_FFMPEG =
    spawnSync(process.env['IPTVNATOR_FFMPEG_PATH'] ?? 'ffmpeg', ['-version'])
        .status === 0;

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
test.skip(!HAS_FFMPEG, 'The relay needs FFmpeg on this machine');

let provider: Server;
let channelUrl: string;

test.beforeAll(async () => {
    provider = createServer((_request, response) => {
        response.writeHead(200, {
            'Content-Type': 'video/mp2t',
            'Access-Control-Allow-Origin': '*',
        });
        createReadStream(FIXTURE).pipe(response);
    });
    await new Promise<void>((resolve) =>
        provider.listen(0, '127.0.0.1', resolve)
    );
    const { port } = provider.address() as AddressInfo;
    channelUrl = `http://127.0.0.1:${port}/live/1.ts`;
});

test.afterAll(async () => {
    provider?.closeAllConnections();
    await new Promise((resolve) => provider?.close(resolve));
});

function decodedAudioBytes(page: Page): Promise<number> {
    return page
        .locator('app-web-player-view video')
        .first()
        .evaluate(
            (element) =>
                (element as { webkitAudioDecodedByteCount?: number })
                    .webkitAudioDecodedByteCount ?? 0
        );
}

test('@web @m3u a silent Dolby channel gets its sound from the server', async ({
    page,
}) => {
    await page.addInitScript(() => {
        const play = HTMLMediaElement.prototype.play;
        HTMLMediaElement.prototype.play = function () {
            // Muted elements still decode audio, so the counters stay valid
            // without the host's audio-output clock.
            this.muted = true;
            return play.call(this);
        };
    });
    // Point the app at the spec's backend, as a self-hosted install does.
    await page.route('**/assets/app-config.js', (route) =>
        route.fulfill({
            contentType: 'application/javascript',
            body: `window.__IPTVNATOR_CONFIG__ = { BACKEND_URL: ${JSON.stringify(WEB_BACKEND_URL)} };\n`,
        })
    );
    await page.goto('/workspace/settings');
    test.skip(
        !(await page.evaluate(() =>
            MediaSource.isTypeSupported('video/mp4;codecs=avc1.42c01e')
        )),
        'This Chromium has no H.264 decoder'
    );

    await page.getByText('Experiments', { exact: true }).first().click();
    const lab = page.locator('[data-test-id="labs-serverAudio"]');
    await expect(lab).toContainText('1 of 1 ready');
    await lab.getByRole('switch').click();
    await expect(lab.getByRole('switch')).toBeChecked();

    await page.goto('/');
    await page.locator('[data-test-id="header-add-source"]').click();
    const dialog = page.getByRole('dialog');
    await openAddSourceForm(dialog, 'text');
    await dialog
        .locator('textarea')
        .fill(
            [
                '#EXTM3U',
                '#EXTINF:-1 tvg-id="ac3" group-title="Audio",Dolby Channel',
                channelUrl,
            ].join('\n')
        );
    await Promise.all([
        page.waitForURL(/\/workspace\/playlists\/.+\/all$/),
        dialog.getByRole('button', { name: 'Add source', exact: true }).click(),
    ]);
    await page.getByText('1. Dolby Channel').click();

    await expect(page.getByText(/Your server can convert it/)).toBeVisible({
        timeout: 30_000,
    });
    expect(await decodedAudioBytes(page)).toBe(0);

    await page.getByRole('button', { name: 'Turn on sound' }).click();

    await expect
        .poll(() => decodedAudioBytes(page), { timeout: 30_000 })
        .toBeGreaterThan(0);
});
