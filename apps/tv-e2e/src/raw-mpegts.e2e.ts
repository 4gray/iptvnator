import { expect, test } from '@playwright/test';
import { addSource, nav, start } from './helpers';
import { playLive } from './live-media';

// Opt-in fixture is a locally generated H264/AAC test pattern, not provider media.
test('raw MPEG-TS lazily attaches the packaged engine to the real player', async ({
    page,
}) => {
    const fixture = process.env['TV_SYNTHETIC_RAW_TS'];
    test.skip(
        !fixture,
        'Requires a locally generated synthetic H264/AAC TS fixture'
    );
    expect(fixture).toMatch(/synthetic-h264-aac\.ts$/);
    let engineLoads = 0;
    const requests: string[] = [];
    page.on('request', (request) => {
        if (request.url().endsWith('/engines/mpegts.js')) engineLoads++;
    });
    await start(page);
    await addSource(page, 'xtream');
    const video = await playLive(page);
    const exact = await video.evaluate((el: HTMLVideoElement) =>
        new URL(el.currentSrc).searchParams.get('channel')!
    );
    expect(exact).toMatch(/\.m3u8$/);
    expect(engineLoads).toBe(0);
    const ts = exact.replace(/\.m3u8$/, '.ts');
    await page.route(ts, (route) => {
        requests.push(route.request().url());
        return route.fulfill({
            path: fixture!,
            contentType: 'video/mp2t',
            headers: { 'Access-Control-Allow-Origin': '*' },
        });
    });
    // Remove the existing HLS synthetic native URL/capability shim for the actual TS attempt.
    await video.evaluate((el: HTMLVideoElement) => {
        Reflect.deleteProperty(el, 'src');
        Reflect.deleteProperty(el, 'appendChild');
        Reflect.deleteProperty(el, 'canPlayType');
        el.loop = false;
    });
    const opener = page.getByRole('button', { name: 'Stream format' });
    await opener.click();
    await page
        .getByRole('dialog', { name: 'Stream format' })
        .getByRole('button', { name: 'MPEG-TS', exact: true })
        .click();
    await expect
        .poll(
            () =>
                video.evaluate((el: HTMLVideoElement) => ({
                    blob: el.currentSrc.startsWith('blob:'),
                    decoded: el.videoWidth > 0 && el.currentTime > 0.1,
                })),
            { timeout: 15000 }
        )
        .toEqual({ blob: true, decoded: true });
    expect(engineLoads).toBe(1);
    expect(requests).toEqual([ts]);
    await expect(opener).toHaveText('Format: MPEG-TS');
});
// Exercise automatic fallback as well as explicit format selection, without substituting the decoder.
test('native HLS failure falls back to the exact advertised raw TS asset', async ({
    page,
}) => {
    const fixture = process.env['TV_SYNTHETIC_RAW_TS'];
    test.skip(
        !fixture,
        'Requires a locally generated synthetic H264/AAC TS fixture'
    );
    expect(fixture).toMatch(/synthetic-h264-aac\.ts$/);
    let engineLoads = 0;
    const hls: string[] = [];
    const ts: string[] = [];
    page.on('request', (request) => {
        if (request.url().endsWith('/engines/mpegts.js')) engineLoads++;
    });
    await start(page);
    await addSource(page, 'xtream');
    await page.route(/\/live\/[^/]+\/[^/]+\/[^/?]+\.m3u8(?:\?|$)/, (route) => {
        hls.push(route.request().url());
        return route.fulfill({
            status: 400,
            body: 'synthetic native HLS rejection',
            headers: { 'Access-Control-Allow-Origin': '*' },
        });
    });
    await page.route(/\/live\/[^/]+\/[^/]+\/[^/?]+\.ts(?:\?|$)/, (route) => {
        ts.push(route.request().url());
        return route.fulfill({
            path: fixture!,
            contentType: 'video/mp2t',
            headers: { 'Access-Control-Allow-Origin': '*' },
        });
    });
    await nav(page, 'TV', true);
    const video = page.locator('video');
    await video.evaluate((element: HTMLVideoElement) => {
        element.muted = true;
    });
    expect(engineLoads).toBe(0);
    await page.locator('.channel').first().click();
    await expect
        .poll(
            () =>
                video.evaluate((element: HTMLVideoElement) => ({
                    width: element.videoWidth,
                    height: element.videoHeight,
                    active: element.currentTime > 0.1,
                    blob: element.currentSrc.startsWith('blob:'),
                })),
            { timeout: 15000 }
        )
        .toEqual({ width: 320, height: 180, active: true, blob: true });
    expect(hls.length).toBeGreaterThan(0);
    expect(ts).toEqual([hls[0].replace(/\.m3u8(?=\?|$)/, '.ts')]);
    expect(engineLoads).toBe(1);
});

test('raw TS HTTP refusal logs only the actual engine category and HTTP status', async ({
    page,
}) => {
    await start(page);
    await addSource(page, 'xtream');
    await page.route(/\/live\/[^/]+\/[^/]+\/[^/?]+\.m3u8(?:\?|$)/, (route) =>
        route.fulfill({
            status: 400,
            headers: { 'Access-Control-Allow-Origin': '*' },
        })
    );
    await page.route(/\/live\/[^/]+\/[^/]+\/[^/?]+\.ts(?:\?|$)/, (route) =>
        route.fulfill({
            status: 403,
            body: 'synthetic-private-marker',
            headers: { 'Access-Control-Allow-Origin': '*' },
        })
    );
    await nav(page, 'TV', true);
    const video = page.locator('video');
    await video.evaluate((el: HTMLVideoElement) => {
        el.muted = true;
    });
    await page.locator('.channel').first().click();
    await expect
        .poll(
            () =>
                page.evaluate(() => {
                    const serialized =
                        localStorage.getItem('iptvnator.tv.log') || '';
                    return {
                        found: serialized.includes(
                            'MPEG-TS engine error (NetworkError/HttpStatusCodeInvalid, HTTP 403)'
                        ),
                        marker: serialized.includes('synthetic-private-marker'),
                    };
                }),
            { timeout: 15000 }
        )
        .toEqual({ found: true, marker: false });
});
