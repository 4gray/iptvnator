import type { Page } from '@playwright/test';
import { openAddSourceForm } from './add-source-form';
import { expect, test } from './fixtures';
import {
    addStalkerPortal,
    interceptStalkerRequests,
    MOCK_SERVER as stalkerMock,
} from './stalker-portal.fixture';
import { playFirstItvChannel } from './stalker-itv-playback.fixture';
import { configureMockProviderBackend } from './provider-target-route';
import {
    configureLiveFormat,
    liveChannels,
    observeLiveFormatMedia,
} from './xtream-live-format.fixture';
import {
    addXtreamPortal,
    interceptXtreamRequests,
    MOCK_SERVER,
} from './xtream-series-playback.fixture';

test.use({
    launchOptions: { args: ['--autoplay-policy=no-user-gesture-required'] },
    serviceWorkers: 'block',
});
test.skip(
    ({ browserName }) => browserName !== 'chromium',
    'Decoded audio counters require Chromium'
);

// Playing time alone can advance on a black screen or a silent audio track.
async function expectDecodedMedia(page: Page) {
    const video = page.locator('app-web-player-view video').first();
    const sample = () =>
        video.evaluate((v: HTMLVideoElement) => {
            const { totalVideoFrames, droppedVideoFrames } =
                v.getVideoPlaybackQuality();
            const audio = (
                v as HTMLVideoElement & { webkitAudioDecodedByteCount?: number }
            ).webkitAudioDecodedByteCount;
            return {
                playing: !v.paused && v.videoWidth > 0 && v.currentTime > 0.5,
                time: v.currentTime,
                frames: totalVideoFrames - droppedVideoFrames,
                audioBytes: audio ?? 0,
            };
        });
    // Take a fresh baseline on each call, including after a discontinuity.
    // Counts accumulated before the boundary cannot prove playback continued.
    const before = await sample();
    await expect
        .poll(
            async () => {
                const after = await sample();
                return {
                    playing: after.playing && after.time > before.time + 0.25,
                    picture: after.frames > before.frames + 3,
                    sound: after.audioBytes > before.audioBytes,
                };
            },
            { timeout: 35_000 }
        )
        .toEqual({ playing: true, picture: true, sound: true });
    await expect(
        page.locator('[data-test-id="playback-diagnostic-banner"]')
    ).toBeHidden();
}

async function importPlaylist(page: Page, text: string) {
    await configureMockProviderBackend(page);
    await page.goto('/');
    await page.locator('[data-test-id="header-add-source"]').click();
    const dialog = page.getByRole('dialog');
    await openAddSourceForm(dialog, 'text');

    await dialog.locator('textarea').fill(text);
    await dialog
        .getByRole('button', { name: 'Add source', exact: true })
        .click();
    const channels = page.locator('[data-test-id="channel-item"]');
    await channels.first().click();
    return channels;
}

for (const file of ['52000.ts', '53008.mpd', '53009.mkv']) {
    test(`@web @m3u local ${file} renders video and decodes audio`, async ({
        page,
    }) => {
        test.setTimeout(60_000);
        await importPlaylist(
            page,
            `#EXTM3U\n#EXTINF:-1,Demo signal\n${MOCK_SERVER}/demo/live/${file}`
        );
        await expect(
            page.locator('app-web-player-view video').first()
        ).toBeVisible();
        await expectDecodedMedia(page);
    });
}

test('@web @m3u the guided demo keeps picture and sound after changing channels', async ({
    page,
}) => {
    test.setTimeout(90_000);
    const playlist = await page.request.get(
        `${MOCK_SERVER}/demo/channels.m3u8`
    );
    expect(playlist.ok()).toBe(true);
    const channels = await importPlaylist(page, await playlist.text());
    await expectDecodedMedia(page);
    const segment = page.waitForResponse(
        (response) =>
            new URL(response.url()).pathname === '/demo/live/52001.ts' &&
            response.ok()
    );
    await channels.nth(1).click();
    await segment;
    await expectDecodedMedia(page);
});

test('@web @stalker marketing keeps playing across an HLS discontinuity', async ({
    page,
}) => {
    test.setTimeout(85_000);
    await configureMockProviderBackend(page);
    await interceptStalkerRequests(page);
    await page.goto('/');
    await addStalkerPortal(page, { mac: '00:1A:79:00:00:07' });
    const segments = new Set<string>();
    page.on('response', (response) => {
        if (
            response.ok() &&
            response
                .url()
                .startsWith(stalkerMock + '/demo/live/52000.ts?segment=')
        ) {
            segments.add(response.url());
        }
    });
    const links = await playFirstItvChannel(page);
    expect(links.length).toBeGreaterThan(0);
    await expectDecodedMedia(page);
    const video = page.locator('app-web-player-view video').first();
    // Live players can start at any segment in the window, so compare deltas.
    const start = await video.evaluate((v: HTMLVideoElement) => v.currentTime);
    await expect
        .poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime), {
            timeout: 32_000,
        })
        .toBeGreaterThan(start + 13);
    expect(segments.size).toBeGreaterThan(1);
    await expectDecodedMedia(page);
});

test('@web @xtream a denied HLS manifest falls back to one audible TS stream with frames', async ({
    page,
}) => {
    test.setTimeout(90_000);
    await configureMockProviderBackend(page);
    await interceptXtreamRequests(page);
    await page.goto('/');
    await configureLiveFormat(page, 'html5');
    await addXtreamPortal(page, {
        name: 'Signal diagnostics',
        username: 'edge',
        password: 'edge',
    });
    await page.getByRole('link', { name: 'Live TV', exact: true }).click();
    await page
        .locator('.context-panel .category-item[data-category-id="5404"]')
        .click();
    const media = observeLiveFormatMedia(page);
    await liveChannels(page).filter({ hasText: 'Lantern Annex' }).click();
    await expectDecodedMedia(page);
    expect(media).toContainEqual({ file: '53012.m3u8', status: 403 });
    expect(media.filter(({ file }) => file === '53012.ts')).toEqual([
        { file: '53012.ts', status: 200 },
    ]);
});
