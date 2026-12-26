import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { NativePlayer } from '@iptvnator/tv/data-access';
import { Media, Progress } from '@iptvnator/tv/util';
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
