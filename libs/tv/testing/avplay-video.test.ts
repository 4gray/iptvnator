import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM, VirtualConsole } from 'jsdom';
import { avplayForLive, installAvplay } from '@iptvnator/tv/data-access';

function samsungTv(setting?: string) {
    // jsdom reports the media methods it lacks; the test does not need them.
    const dom = new JSDOM('<div><video></video></div>', {
        url: 'https://tv.example',
        virtualConsole: new VirtualConsole(),
    });
    const { window } = dom;
    if (setting)
        window.localStorage.setItem(
            'iptvnator-tv-samsung-file-player',
            setting
        );
    Object.assign(globalThis, {
        window,
        document: window.document,
        HTMLMediaElement: window.HTMLMediaElement,
        Element: window.Element,
        MutationObserver: window.MutationObserver,
        CustomEvent: window.CustomEvent,
    });
    const opened: string[] = [];
    const avplay = {
        open: (url: string) => void opened.push(url),
        close: () => undefined,
        setListener: () => undefined,
        setDisplayRect: () => undefined,
        setDisplayMethod: () => undefined,
        prepareAsync: () => undefined,
        pause: () => undefined,
    };
    const video = window.document.querySelector('video') as HTMLVideoElement;
    const remove = installAvplay(video, avplay as never);
    const load = (url: string) => {
        video.src = url;
        video.load();
    };
    return { video, opened, load, remove };
}

test('the Samsung player opens files only while its setting is on', () => {
    const off = samsungTv();
    off.load('https://media.example/movie/1.mkv');
    assert.deepEqual(off.opened, []);
    off.remove();

    const on = samsungTv('on');
    on.load('https://media.example/movie/1.mkv');
    on.load('https://media.example/movie/2.m3u8');
    on.load('https://media.example/movie/3.MP4?token=synthetic');
    assert.deepEqual(on.opened, [
        'https://media.example/movie/1.mkv',
        'https://media.example/movie/3.MP4?token=synthetic',
    ]);
    on.remove();
});

test('a live channel that ends in .mp4 stays with HTML video', () => {
    const tv = samsungTv('on');
    avplayForLive(tv.video, true);
    tv.load('https://media.example/live/1.mp4');
    assert.deepEqual(tv.opened, []);
    assert.equal(
        tv.video.getAttribute('src'),
        'https://media.example/live/1.mp4'
    );
    avplayForLive(tv.video, false);
    tv.load('https://media.example/movie/1.mp4');
    assert.deepEqual(tv.opened, ['https://media.example/movie/1.mp4']);
    tv.remove();
});
