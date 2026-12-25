import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { NativePlayer } from '@iptvnator/tv/data-access';
import { Media, Progress } from '@iptvnator/tv/util';
test('native player records only confirmed playback, saves on pause and exposes write failures', async () => {
    const dom = new JSDOM('<video></video>');
    const previousDocument = globalThis.document;
    const previousWindow = globalThis.window;
    Object.assign(globalThis, {
        document: dom.window.document,
        window: dom.window,
    });
    const video = dom.window.document.querySelector('video');
    assert.ok(video);
    Object.defineProperties(video, {
        paused: { value: false },
        currentSrc: { get: () => video.src },
        load: {
            value() {
                return undefined;
            },
        },
        play: { value: async () => undefined },
        pause: {
            value() {
                return undefined;
            },
        },
        duration: { value: 100, configurable: true },
        readyState: { value: 4 },
        currentTime: { value: 0, writable: true },
    });
    const saved: Progress[] = [];
    const errors: string[] = [];
    let fail = false;
    let retrySave: (() => Promise<void>) | undefined;
    const player = new NativePlayer(
        video,
        async (p) => {
            if (fail) throw new Error('quota');
            saved.push(p);
        },
        (m) => errors.push(m),
        () => undefined,
        (message, retry) => {
            errors.push(message);
            retrySave = retry;
        }
    );
    const item: Media = {
        id: 'm',
        sourceId: 's',
        providerId: '1',
        kind: 'movie',
        title: 'Movie',
        raw: {},
    };
    try {
        await player.play(item, { url: 'https://cdn.invalid/video.mp4' }, 22);
        player.persist();
        assert.equal(saved.length, 0);
        video.dispatchEvent(new dom.window.Event('loadedmetadata'));
        assert.equal(video.currentTime, 0);
        video.dispatchEvent(new dom.window.Event('playing'));
        assert.equal(video.currentTime, 22);
        video.dispatchEvent(new dom.window.Event('seeked'));
        await Promise.resolve();
        assert.equal(saved.length, 1);
        video.currentTime = 30;
        video.dispatchEvent(new dom.window.Event('pause'));
        await Promise.resolve();
        assert.equal(saved.at(-1)?.seconds, 30);
        fail = true;
        player.persist();
        await Promise.resolve();
        await Promise.resolve();
        assert.ok(errors.some((m) => m.includes('could not be saved')));
        player.stop();
        const count = saved.length;
        player.persist();
        assert.equal(saved.length, count);
        await Promise.resolve();
        await Promise.resolve();
        fail = false;
        assert.ok(retrySave);
        await retrySave();
        assert.equal(saved.at(-1)?.seconds, 30);
        assert.equal(saved.at(-1)?.item.id, item.id);
        await player.play(item, { url: 'https://cdn.invalid/video.mp4' }, 0, 4);
        video.dispatchEvent(new dom.window.Event('playing'));
        Object.defineProperty(video, 'duration', {
            value: Infinity,
            configurable: true,
        });
        video.dispatchEvent(new dom.window.Event('ended'));
        await Promise.resolve();
        assert.equal(saved.at(-1)?.watched, true);
        assert.equal(saved.at(-1)?.duration, 0);
        assert.equal(saved.at(-1)?.revision, 4);
        player.stop();
        await Promise.resolve();
        assert.equal(saved.at(-1)?.watched, true);

        await player.play(item, { url: 'https://cdn.invalid/video.mp4' }, 0, 4);
        Object.defineProperty(video, 'duration', {
            value: 100,
            configurable: true,
        });
        video.currentTime = 100;
        video.dispatchEvent(new dom.window.Event('playing'));
        video.dispatchEvent(new dom.window.Event('ended'));
        player.seekTo(22);
        video.dispatchEvent(new dom.window.Event('seeked'));
        assert.equal(saved.at(-1)?.seconds, 22);
        assert.equal(saved.at(-1)?.watched, undefined);

        video.currentTime = 100;
        video.dispatchEvent(new dom.window.Event('ended'));
        player.seekTo(0);
        video.dispatchEvent(new dom.window.Event('seeked'));
        assert.equal(saved.at(-1)?.seconds, 0);
        assert.equal(saved.at(-1)?.watched, undefined);
    } finally {
        player.dispose();
        dom.window.close();
        Object.assign(globalThis, {
            document: previousDocument,
            window: previousWindow,
        });
    }
});

for (const scenario of [
    'retry succeeds',
    'pause cancels retry',
    'stop cancels retry',
    'retry fails',
    'readiness arrives later',
    'replacement cancels retry',
    'pending selection retires retry',
    'resume supersedes retry',
    'non-transient failure',
    'media error prevents retry',
] as const) {
    test(`native startup AbortError: ${scenario}`, async () => {
        const dom = new JSDOM('<video></video>');
        const previous = {
            document: globalThis.document,
            window: globalThis.window,
        };
        Object.assign(globalThis, {
            document: dom.window.document,
            window: dom.window,
        });
        const video = dom.window.document.querySelector('video');
        assert.ok(video);
        let attempts = 0,
            loads = 0;
        let ready = scenario !== 'readiness arrives later';
        Object.defineProperties(video, {
            paused: { value: true },
            readyState: { get: () => (ready ? 4 : 0) },
            error: {
                get: () =>
                    scenario === 'media error prevents retry'
                        ? { code: 4 }
                        : null,
            },
            load: {
                value: () => {
                    loads++;
                },
            },
            pause: { value: () => undefined },
            play: {
                value: async () => {
                    attempts++;
                    if (attempts === 1 || scenario === 'retry fails')
                        throw new DOMException(
                            'Interrupted by native load',
                            scenario === 'non-transient failure'
                                ? 'NotSupportedError'
                                : 'AbortError'
                        );
                },
            },
        });
        const errors: string[] = [],
            saved: Progress[] = [];
        const player = new NativePlayer(
            video,
            async (p) => {
                saved.push(p);
            },
            (m) => errors.push(m),
            () => undefined
        );
        const item: Media = {
            id: 'm',
            sourceId: 's',
            providerId: '1',
            kind: 'movie',
            title: 'Movie',
            raw: {},
        };
        try {
            const opening = player.play(
                item,
                { url: 'https://cdn.invalid/video.mkv' },
                22
            );
            // Let the rejected play settle and its readiness wait begin.
            await new Promise<void>((resolve) => setImmediate(resolve));
            if (scenario === 'readiness arrives later') {
                await new Promise<void>((resolve) => setTimeout(resolve, 300));
                assert.equal(attempts, 1, 'no retry before readiness');
                ready = true;
            }
            if (scenario === 'replacement cancels retry')
                await player.play(
                    { ...item, id: 'next' },
                    { url: 'https://cdn.invalid/next.mkv' },
                    0
                );
            if (scenario === 'pending selection retires retry')
                player.cancelPendingStart();
            if (scenario === 'resume supersedes retry') player.resume();
            if (scenario === 'pause cancels retry') player.pause();
            if (scenario === 'stop cancels retry') player.stop();
            await opening;
            const singleAttempt = [
                'pending selection retires retry',
                'pause cancels retry',
                'stop cancels retry',
                'non-transient failure',
                'media error prevents retry',
            ].includes(scenario);
            assert.equal(attempts, singleAttempt ? 1 : 2);
            const failed = [
                'retry fails',
                'non-transient failure',
                'media error prevents retry',
            ].includes(scenario);
            assert.equal(errors.length, failed ? 1 : 0);
            if (scenario === 'replacement cancels retry')
                assert.equal(player.item?.id, 'next');
            if (scenario === 'pending selection retires retry') {
                assert.equal(player.item?.id, item.id);
                assert.equal(loads, 2);
            }
            assert.equal(
                saved.length,
                0,
                'no progress saved until confirmed native playback/seek'
            );
            if (!scenario.includes('cancels'))
                assert.equal(
                    loads,
                    2,
                    'retry uses loaded media, never reloads'
                );
        } finally {
            player.dispose();
            dom.window.close();
            Object.assign(globalThis, previous);
        }
    });
}

test('native save retry captured under A cannot write after profile B activates', async () => {
    const dom = new JSDOM('<video></video>');
    const previousDocument = globalThis.document;
    const previousWindow = globalThis.window;
    Object.assign(globalThis, {
        document: dom.window.document,
        window: dom.window,
    });
    const video = dom.window.document.querySelector('video');
    assert.ok(video);
    Object.defineProperties(video, {
        paused: { value: false },
        currentSrc: { get: () => video.src },
        load: { value: () => undefined },
        play: { value: async () => undefined },
        pause: { value: () => undefined },
        duration: { value: 100 },
        readyState: { value: 4 },
        currentTime: { value: 10, writable: true },
    });
    const item: Media = {
        id: 'same-title',
        sourceId: 'source',
        providerId: '1',
        kind: 'movie',
        title: 'Title',
        raw: {},
    };
    const writes: string[] = [];
    let active = 'A';
    let retry: (() => Promise<void>) | undefined;
    let fail = true;
    const player = new NativePlayer(
        video,
        async () => {
            writes.push('unscoped');
        },
        () => undefined,
        () => undefined,
        (_message, save) => {
            retry = save;
        }
    );
    const scope = (id: string) => ({
        owns: () => active === id,
        save: async () => {
            if (fail) throw new Error('synthetic disk failure');
            writes.push(id);
        },
    });
    try {
        await player.play(
            item,
            { url: 'https://video.test/item.mp4' },
            0,
            0,
            scope('A')
        );
        video.dispatchEvent(new dom.window.Event('playing'));
        await Promise.resolve();
        assert.ok(retry);
        const oldRetry = retry;
        player.stop();
        active = 'B';
        fail = false;
        await assert.rejects(oldRetry());
        await player.play(
            item,
            { url: 'https://video.test/item.mp4' },
            0,
            0,
            scope('B')
        );
        video.dispatchEvent(new dom.window.Event('playing'));
        await Promise.resolve();
        assert.deepEqual(writes, ['B']);
    } finally {
        player.dispose();
        Object.assign(globalThis, {
            document: previousDocument,
            window: previousWindow,
        });
        dom.window.close();
    }
});

test('unconfirmed VOD startup has a bounded retryable failure and retiring it prevents late errors or history', async (t) => {
    const dom = new JSDOM('<video></video>');
    const previous = {
        document: globalThis.document,
        window: globalThis.window,
    };
    Object.assign(globalThis, {
        document: dom.window.document,
        window: dom.window,
    });
    const video = dom.window.document.querySelector('video')!;
    let attempts = 0;
    Object.defineProperties(video, {
        load: { value: () => undefined },
        play: {
            value: () => {
                attempts++;
                return new Promise<void>(() => undefined);
            },
        },
        pause: { value: () => undefined },
        paused: { value: true },
    });
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const errors: string[] = [],
        saved: Progress[] = [];
    const player = new NativePlayer(
        video,
        async (p) => {
            saved.push(p);
        },
        (m) => errors.push(m),
        () => undefined
    );
    const item: Media = {
        id: 'vod',
        sourceId: 'source',
        providerId: '1',
        kind: 'movie',
        title: 'Fixture',
        raw: {},
    };
    try {
        const opening = player.play(
            item,
            { url: 'https://cdn.invalid/fixture.mp4' },
            0
        );
        t.mock.timers.tick(24999);
        assert.equal(errors.length, 0);
        t.mock.timers.tick(1);
        await opening;
        assert.equal(errors.length, 1);
        assert.match(errors[0], /25 seconds/);
        assert.equal(attempts, 1);
        const replacement = player.play(
            { ...item, id: 'next' },
            { url: 'https://cdn.invalid/next.mp4' },
            0
        );
        player.stop();
        await replacement;
        t.mock.timers.tick(30000);
        assert.equal(errors.length, 1);
        assert.equal(saved.length, 0);
    } finally {
        player.dispose();
        t.mock.timers.reset();
        dom.window.close();
        Object.assign(globalThis, previous);
    }
});
