import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { NativePlayer } from '@iptvnator/tv/data-access';
import type { Media } from '@iptvnator/tv/util';

test('native maybe-TS with no picture retires its pipeline and starts exact MSE once', async (t) => {
    const dom = new JSDOM('<head></head><video></video>', {
        pretendToBeVisual: true,
    });
    const prior = {
        window: globalThis.window,
        document: globalThis.document,
        MediaSource: globalThis.MediaSource,
    };
    Object.assign(globalThis, {
        window: dom.window,
        document: dom.window.document,
        MediaSource: { isTypeSupported: () => true },
    });
    t.mock.timers.enable({ apis: ['setInterval', 'Date'] });
    const video = dom.window.document.querySelector('video')!;
    const url = 'https://fixture.invalid/live/42.ts';
    const state = {
        decoderLoads: 0,
        mseLivePlayback: true,
        liveNativeStarts: 0,
        paused: false,
        attached: false,
        nativeError: null as { code: number } | null,
        nativeGood: false,
        nativeClock: 0,
        rejectNative: false,
        retiredLoads: 0,
    };
    const requests: string[] = [],
        failures: string[] = [];
    const current = () => video.getAttribute('src') || '';
    Object.defineProperties(video, {
        canPlayType: {
            value: (type: string) => (type === 'video/mp2t' ? 'maybe' : ''),
        },
        currentSrc: { get: current },
        currentTime: { get: () => (state.attached ? 1 : state.nativeClock) },
        readyState: { get: () => (state.attached || state.nativeGood ? 4 : 0) },
        videoWidth: {
            get: () => (state.attached || state.nativeGood ? 320 : 0),
        },
        videoHeight: {
            get: () => (state.attached || state.nativeGood ? 180 : 0),
        },
        webkitDecodedFrameCount: {
            get: () =>
                state.attached || state.nativeGood ? 25 + state.nativeClock : 0,
        },
        paused: { get: () => state.paused },
        error: { get: () => state.nativeError },
        load: {
            value: () => {
                if (!current()) {
                    state.retiredLoads++;
                    // Old native teardown emits an error while the replacement
                    // engine attaches; that event must not cancel the new owner.
                    state.nativeError = null;
                    video.dispatchEvent(new dom.window.Event('error'));
                }
            },
        },
        pause: {
            value: () => {
                state.paused = true;
            },
        },
        play: {
            value: () => {
                state.paused = false;
                if (state.attached) return Promise.resolve();
                state.liveNativeStarts++;
                if (state.nativeGood) return Promise.resolve();
                if (state.rejectNative)
                    return Promise.reject({ name: 'NetworkError' });
                return new Promise<void>(() => undefined);
            },
        },
    });
    const engine = {
        on: () => undefined,
        attachMediaElement: () => {
            state.attached = true;
            video.src = 'blob:synthetic-mse';
        },
        load: () => undefined,
        pause: () => undefined,
        unload: () => undefined,
        detachMediaElement: () => {
            state.attached = false;
        },
        destroy: () => undefined,
    };
    Object.assign(dom.window, {
        mpegts: {
            getFeatureList: () => ({ mseLivePlayback: state.mseLivePlayback }),
            LoggingControl: { enableAll: true },
            Events: { ERROR: 'error' },
            createPlayer: (input: { url: string }) => {
                requests.push(input.url);
                return engine;
            },
        },
    });
    const append = dom.window.document.head.appendChild.bind(
        dom.window.document.head
    );
    dom.window.document.head.appendChild = <T extends Node>(node: T): T => {
        const result = append(node);
        if (node instanceof dom.window.HTMLScriptElement) {
            state.decoderLoads++;
            queueMicrotask(() =>
                node.dispatchEvent(new dom.window.Event('load'))
            );
        }
        return result;
    };
    const player = new NativePlayer(
        video,
        async () => undefined,
        (m) => failures.push(m),
        () => undefined
    );
    const item: Media = {
        id: '42',
        sourceId: 's',
        providerId: '42',
        kind: 'live',
        title: 'Synthetic',
        raw: {},
    };
    try {
        await verifyNativeTsScenarios(t, {
            video,
            dom,
            player,
            item,
            url,
            requests,
            failures,
            current,
            state,
        });
    } finally {
        player.dispose();
        t.mock.timers.reset();
        dom.window.close();
        Object.assign(globalThis, prior);
    }
});

async function verifyNativeTsScenarios(
    t: TestContext,
    h: {
        video: HTMLVideoElement;
        dom: JSDOM;
        player: NativePlayer;
        item: Media;
        url: string;
        requests: string[];
        failures: string[];
        current: () => string;
        state: {
            decoderLoads: number;
            mseLivePlayback: boolean;
            liveNativeStarts: number;
            paused: boolean;
            attached: boolean;
            nativeError: { code: number } | null;
            nativeGood: boolean;
            nativeClock: number;
            rejectNative: boolean;
            retiredLoads: number;
        };
    }
) {
    const {
        video,
        dom,
        player,
        item,
        url,
        requests,
        failures,
        current,
        state,
    } = h;
    void player.play(item, { url }, 0);
    assert.equal(current(), url);
    assert.equal(state.liveNativeStarts, 1);
    assert.equal(state.decoderLoads, 0);
    for (let second = 0; second < 9; second++) t.mock.timers.tick(1000);
    assert.equal(
        state.decoderLoads,
        0,
        'working native opportunity is preserved'
    );
    t.mock.timers.tick(1000);
    for (let i = 0; i < 15; i++) await Promise.resolve();
    assert.deepEqual(requests, [url], 'same exact TS source selected once');
    assert.equal(current(), 'blob:synthetic-mse');
    assert.equal(state.decoderLoads, 1);
    assert.equal(state.liveNativeStarts, 1);
    assert.equal(failures.length, 0);
    video.dispatchEvent(new dom.window.Event('playing'));
    state.nativeError = { code: 4 };
    video.dispatchEvent(new dom.window.Event('error'));
    for (let i = 0; i < 6; i++) await Promise.resolve();
    assert.deepEqual(
        requests,
        [url],
        'late decoder error cannot trigger another TS retry'
    );
    // Successful native TS retains the native pipeline and does not load MSE.
    player.stop();
    state.nativeError = null;
    state.nativeGood = true;
    state.nativeClock = 0;
    await player.play(item, { url }, 0);
    video.dispatchEvent(new dom.window.Event('playing'));
    for (let i = 0; i < 15; i++) {
        state.nativeClock++;
        t.mock.timers.tick(1000);
    }
    assert.deepEqual(
        requests,
        [url],
        'confirmed native motion does not switch'
    );
    player.stop();

    // User pause retires the startup deadline.
    state.nativeGood = false;
    state.nativeClock = 0;
    void player.play(item, { url }, 0);
    player.pause();
    t.mock.timers.tick(15000);
    assert.deepEqual(requests, [url], 'paused pending startup must not retry');
    player.stop();

    // Network-error event triggers one exact retry and clears native before attachment.
    void player.play(item, { url }, 0);
    const beforeRetire = state.retiredLoads;
    state.nativeError = { code: 2 };
    video.dispatchEvent(new dom.window.Event('error'));
    for (let i = 0; i < 15; i++) await Promise.resolve();
    assert.deepEqual(requests, [url, url]);
    assert.equal(state.retiredLoads, beforeRetire + 1);
    assert.equal(current(), 'blob:synthetic-mse');
    player.stop();

    // A rejected native play promise takes the same bounded path.
    state.rejectNative = true;
    await player.play(item, { url }, 0);
    for (let i = 0; i < 15; i++) await Promise.resolve();
    assert.deepEqual(requests, [url, url, url]);
    player.stop();

    // Retire a retry while engine attachment is pending.
    state.rejectNative = false;
    void player.play(item, { url }, 0);
    state.nativeError = { code: 2 };
    video.dispatchEvent(new dom.window.Event('error'));
    player.stop();
    for (let i = 0; i < 15; i++) await Promise.resolve();
    assert.deepEqual(
        requests,
        [url, url, url],
        'late start is fenced by the source revision'
    );

    // MediaSource can exist without live stream IO. A slow native start
    // still has its ordinary 25-second window when MSE cannot replace it.
    state.mseLivePlayback = false;
    const previousFailures = failures.length;
    void player.play(item, { url }, 0);
    for (let second = 0; second < 11; second++) t.mock.timers.tick(1000);
    for (let i = 0; i < 15; i++) await Promise.resolve();
    assert.equal(current(), url, 'an unavailable fallback must not unload TS');
    assert.equal(failures.length, previousFailures);
    state.nativeGood = true;
    video.dispatchEvent(new dom.window.Event('playing'));
    assert.equal(player.hasConfirmedPlayback, true);
}
