import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { NativePlayer } from '@iptvnator/tv/data-access';
import type { Media } from '@iptvnator/tv/util';

const hls = 'https://fixture.invalid/live.m3u8',
    ts = 'https://fixture.invalid/live.ts';
const item: Media = {
    id: 'a',
    sourceId: 's',
    providerId: '1',
    kind: 'live',
    title: 'Synthetic',
    raw: {},
};
const playback = {
    url: hls,
    liveVariants: [
        { format: 'm3u8' as const, url: hls },
        { format: 'ts' as const, url: ts },
    ],
};

test('confirmed audio clock with frozen first picture retries the advertised alternate once; late decoder failure does not loop', async (t) => {
    const dom = new JSDOM('<video></video>', { pretendToBeVisual: true });
    const before = { window: globalThis.window, document: globalThis.document };
    Object.assign(globalThis, {
        window: dom.window,
        document: dom.window.document,
    });
    t.mock.timers.enable({ apis: ['setInterval', 'Date'] });
    const v = dom.window.document.querySelector('video')!;
    let time = 0,
        frames = 1,
        paused = false,
        error: { code: number } | null = null;
    const actual = () =>
        v.getAttribute('src') || v.querySelector('source')?.src || '';
    const failures: string[] = [],
        loads: string[] = [];
    Object.defineProperties(v, {
        load: {
            value: () => {
                loads.push(actual());
                time = 0;
                frames = 1;
                error = null;
            },
        },
        play: {
            value: async () => {
                paused = false;
            },
        },
        pause: {
            value: () => {
                paused = true;
            },
        },
        paused: { get: () => paused },
        error: { get: () => error },
        readyState: { value: 4 },
        currentSrc: { get: actual },
        currentTime: { get: () => time },
        videoWidth: { value: 1920 },
        videoHeight: { value: 1080 },
        webkitDecodedFrameCount: { get: () => frames },
    });
    const p = new NativePlayer(
        v,
        async () => undefined,
        (m) => failures.push(m),
        () => undefined
    );
    try {
        await p.play(item, playback, 0);
        v.dispatchEvent(new dom.window.Event('playing'));
        assert.equal(p.hasConfirmedPlayback, true);
        assert.equal(p.canAutoHideControls, false);
        for (let i = 1; i <= 12; i++) {
            time = i;
            t.mock.timers.tick(1000);
        }
        await Promise.resolve();
        await Promise.resolve();
        assert.equal(actual(), ts);
        assert.equal(failures.length, 0);
        v.dispatchEvent(new dom.window.Event('playing'));
        time = 1;
        frames = 25;
        t.mock.timers.tick(1000);
        assert.equal(p.hasVerifiedPictureMotion, true);
        assert.equal(p.canAutoHideControls, true);
        error = { code: 3 };
        v.dispatchEvent(new dom.window.Event('error'));
        assert.equal(failures.length, 1);
        assert.equal(loads.filter((x) => x === hls).length, 1);
        assert.equal(loads.filter((x) => x === ts).length, 1);
        p.stop();
        t.mock.timers.tick(30000);
        assert.equal(failures.length, 1);
        await p.play(item, playback, 0);
        v.dispatchEvent(new dom.window.Event('playing'));
        error = { code: 3 };
        v.dispatchEvent(new dom.window.Event('error'));
        await Promise.resolve();
        await Promise.resolve();
        assert.equal(
            actual(),
            ts,
            'confirmed native decode errors also retry once'
        );
        p.stop();

        await p.play(item, playback, 0);
        v.dispatchEvent(new dom.window.Event('playing'));
        time = 5;
        t.mock.timers.tick(5000);
        p.pause();
        t.mock.timers.tick(30000);
        assert.equal(
            actual(),
            hls,
            'explicit pause cancels impending format retry'
        );
        assert.equal(failures.length, 1);
        error = { code: 3 };
        v.dispatchEvent(new dom.window.Event('error'));
        assert.equal(
            actual(),
            hls,
            'a late decode error cannot resume a paused channel'
        );
        assert.equal(paused, true);
        p.stop();

        await p.play(item, playback, 0);
        p.cancelPendingStart();
        v.querySelector('source')!.dispatchEvent(new dom.window.Event('error'));
        assert.equal(actual(), hls, 'a retired attempt cannot switch formats');
        assert.equal(failures.length, 1);
        p.stop();

        await p.play(item, { url: hls }, 0);
        v.dispatchEvent(new dom.window.Event('playing'));
        for (let i = 1; i <= 12; i++) {
            time = i;
            t.mock.timers.tick(1000);
        }
        assert.equal(actual(), hls, 'never invent an alternate URL');
        assert.equal(failures.length, 2);
        assert.equal(
            failures[1],
            'Live playback stalled. Select Retry playback or another available format.'
        );
        p.stop();
    } finally {
        p.dispose();
        t.mock.timers.reset();
        dom.window.close();
        Object.assign(globalThis, before);
    }
});
