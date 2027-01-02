import { expect, test } from '@playwright/test';
import { addSource, nav, start, xtream } from './helpers';

test('an HLS-only account retries the same playlist with the local engine after native rejection', async ({
    page,
}) => {
    const fixture = process.env['TV_SYNTHETIC_RAW_TS'];
    test.skip(!fixture, 'Requires a generated synthetic H264/AAC TS fixture');
    expect(fixture).toMatch(/synthetic-h264-aac\.ts$/);
    await start(page);
    const engines: string[] = [];
    page.on('request', (request) => {
        const path = new URL(request.url()).pathname;
        if (path.startsWith('/engines/')) engines.push(path);
    });
    await page.route(`${xtream}/player_api.php?**`, async (route) => {
        const action = new URL(route.request().url()).searchParams.get(
            'action'
        );
        if (action !== 'get_account_info') return route.fallback();
        const response = await route.fetch();
        const json = await response.json();
        json.user_info.allowed_output_formats = ['m3u8'];
        return route.fulfill({ response, json });
    });
    await addSource(page, 'xtream', { backend: '' });
    await nav(page, 'TV');
    const video = page.locator('video');
    await video.evaluate((element: HTMLVideoElement) => {
        element.muted = true;
        const observer = new MutationObserver(() => {
            const source = element.querySelector('source');
            if (!source) return;
            element.dataset.nativePlaylist = source.src;
            observer.disconnect();
        });
        observer.observe(element, { childList: true });
    });
    const playlists: string[] = [];
    const headers = { 'Access-Control-Allow-Origin': '*' };
    await page.route(/\/live\/.+\.m3u8(?:\?|$)/, (route) => {
        if (route.request().resourceType() === 'media')
            return route.fulfill({ status: 400, headers });
        playlists.push(route.request().url());
        return route.fulfill({
            contentType: 'application/vnd.apple.mpegurl',
            headers,
            body: [
                '#EXTM3U',
                '#EXT-X-VERSION:3',
                '#EXT-X-TARGETDURATION:46',
                '#EXTINF:45.021,',
                '/synthetic-segment.ts',
                '#EXT-X-ENDLIST',
                '',
            ].join('\n'),
        });
    });
    await page.route(`${xtream}/synthetic-segment.ts`, (route) =>
        route.fulfill({ path: fixture!, contentType: 'video/mp2t', headers })
    );
    expect(engines).toEqual([]);
    await page.locator('.channel').first().click();
    await expect(video).toHaveAttribute('data-native-playlist', /\.m3u8$/);
    await expect.poll(() => engines).toEqual(['/engines/hls.js']);
    await expect
        .poll(
            () =>
                video.evaluate((v: HTMLVideoElement) => ({
                    decoded: v.videoWidth === 320 && v.videoHeight === 180,
                    playing: !v.paused && v.currentTime > 0.1,
                    mse: v.currentSrc.startsWith('blob:'),
                })),
            { timeout: 15000 }
        )
        .toEqual({ decoded: true, playing: true, mse: true });
    expect(playlists).toEqual([
        await video.getAttribute('data-native-playlist'),
    ]);
    expect(engines).toEqual(['/engines/hls.js']);
    await expect(page.locator('.channel.is-playing')).toHaveCount(1);
    await page.getByRole('button', { name: 'Open fullscreen' }).click();
    await expect(
        page.getByRole('button', { name: 'Stream format' })
    ).toHaveCount(0);
});
