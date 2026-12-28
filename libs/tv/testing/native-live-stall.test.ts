import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NativeLiveStall } from '@iptvnator/tv/data-access';

const fixture = () => ({
    currentTime: 0,
    seeking: false,
    paused: false,
    ended: false,
    videoWidth: 1920,
    videoHeight: 1080,
    webkitDecodedFrameCount: 1,
});
test('continuing media clock with frozen first frame is detected after a bounded grace period', () => {
    const v = fixture();
    const watch = new NativeLiveStall();
    watch.reset(0, v as unknown as HTMLVideoElement);
    for (let i = 1; i < 12; i++) {
        v.currentTime = i;
        assert.equal(
            watch.sample(i * 1000, v as unknown as HTMLVideoElement, true),
            undefined
        );
    }
    v.currentTime = 12;
    assert.equal(
        watch.sample(12000, v as unknown as HTMLVideoElement, true),
        'video-frames'
    );
});
test('healthy motion, unreporting decoder and intentional pause do not create false frame stalls', () => {
    const v = fixture();
    const watch = new NativeLiveStall();
    watch.reset(0, v as unknown as HTMLVideoElement);
    for (let i = 1; i <= 40; i++) {
        v.currentTime = i;
        v.webkitDecodedFrameCount = i * 25;
        assert.equal(
            watch.sample(i * 1000, v as unknown as HTMLVideoElement, true),
            undefined
        );
    }
    v.webkitDecodedFrameCount = 0;
    for (let i = 41; i <= 80; i++) {
        v.currentTime = i;
        assert.equal(
            watch.sample(i * 1000, v as unknown as HTMLVideoElement, true),
            undefined
        );
    }
    v.paused = true;
    assert.equal(
        watch.sample(120000, v as unknown as HTMLVideoElement, true),
        undefined
    );
});
test('no advancing media clock is detected even without decoder counters', () => {
    const v = fixture();
    v.webkitDecodedFrameCount = 0;
    const watch = new NativeLiveStall();
    const video = v as unknown as HTMLVideoElement;
    watch.reset(0, video);
    assert.equal(watch.sample(24999, video, false), undefined);
    assert.equal(watch.sample(25000, video, false), 'media-clock');
});

test('brief buffering remains within grace; a static picture with advancing frame counts is healthy', () => {
    const v = fixture();
    const video = v as unknown as HTMLVideoElement;
    const watch = new NativeLiveStall();
    watch.reset(0, video);
    // Native buffer underrun: no clock / frame progression for 10 seconds.
    assert.equal(watch.sample(10000, video, true), undefined);
    // A slideshow or static broadcast can present repeated images normally.
    for (let i = 11; i <= 45; i++) {
        v.currentTime = i - 10;
        v.webkitDecodedFrameCount = i;
        assert.equal(watch.sample(i * 1000, video, true), undefined);
    }
});
