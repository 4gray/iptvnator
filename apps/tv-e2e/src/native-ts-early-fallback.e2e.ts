import { expect, test } from '@playwright/test';
import type { Route } from '@playwright/test';
import { addSource, start } from './helpers';
import { playLive } from './live-media';

test('maybe-native TS that stalls is unloaded before the same source is decoded with MSE', async ({
    page,
}) => {
    const fixture = process.env['TV_SYNTHETIC_RAW_TS'];
    test.skip(!fixture, 'Requires generated synthetic H264/AAC TS fixture');
    expect(fixture).toMatch(/synthetic-h264-aac\.ts$/);
    let engineLoads = 0;
    page.on('request', (r) => {
        if (r.url().endsWith('/engines/mpegts.js')) engineLoads++;
    });
    await start(page);
    await addSource(page, 'xtream');
    const video = await playLive(page);
    const hls = await video.evaluate((v: HTMLVideoElement) =>
        new URL(v.currentSrc).searchParams.get('channel')!
    );
    const ts = hls.replace(/\.m3u8$/, '.ts');
    const media: string[] = [],
        mse: string[] = [];
    const held: Route[] = [];
    await page.route(ts, (route) => {
        if (route.request().resourceType() === 'media') {
            // Synthetic native TS transport never supplies the first frame.
            media.push(route.request().url());
            held.push(route);
            return;
        }
        mse.push(route.request().url());
        return route.fulfill({
            path: fixture!,
            contentType: 'video/mp2t',
            headers: { 'Access-Control-Allow-Origin': '*' },
        });
    });
    await video.evaluate((v: HTMLVideoElement) => {
        Reflect.deleteProperty(v, 'src');
        Reflect.deleteProperty(v, 'appendChild');
        Reflect.deleteProperty(v, 'canPlayType');
        const native = v.canPlayType.bind(v);
        v.canPlayType = (type) =>
            type === 'video/mp2t' ? 'maybe' : native(type);
        v.loop = false;
    });
    try {
        const opener = page.getByRole('button', { name: 'Stream format' });
        await opener.click();
        const startTime = Date.now();
        await page
            .getByRole('dialog', { name: 'Stream format' })
            .getByRole('button', { name: 'MPEG-TS', exact: true })
            .click();
        await expect.poll(() => media.length).toBe(1);
        expect(engineLoads).toBe(0);
        await expect
            .poll(
                () =>
                    video.evaluate((v: HTMLVideoElement) => ({
                        width: v.videoWidth,
                        height: v.videoHeight,
                        active: v.currentTime > 0.1,
                        blob: v.currentSrc.startsWith('blob:'),
                    })),
                { timeout: 17000 }
            )
            .toEqual({ width: 320, height: 180, active: true, blob: true });
        expect(Date.now() - startTime).toBeGreaterThanOrEqual(9000);
        expect(engineLoads).toBe(1);
        expect(media).toEqual([ts]);
        expect(mse).toEqual([ts]);
        await expect(opener).toHaveText('Format: MPEG-TS');
    } finally {
        for (const route of held) {
            try {
                await route.abort();
            } catch {
                /* native request already retired */
            }
        }
    }
});
