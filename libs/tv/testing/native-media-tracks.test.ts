import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nativeTrackOptions } from '@iptvnator/tv/data-access';

const model = () => {
    const audio = [
        { language: 'en', enabled: true },
        { language: 'fr', enabled: false },
    ];
    const text = [
        { kind: 'subtitles', language: 'en', mode: 'disabled' },
        { kind: 'captions', language: 'fr', mode: 'showing' },
        { kind: 'metadata', language: '', mode: 'hidden' },
    ];
    const video = {
        audioTracks: audio,
        textTracks: text,
    } as unknown as HTMLVideoElement;
    return { audio, text, video };
};
test('select exact real audio track and disable other audio without changing subtitles', async () => {
    const { audio, text, video } = model();
    const options = nativeTrackOptions(video, () => true);
    assert.deepEqual(
        options.audio.map((x) => x.label),
        ['en', 'fr']
    );
    assert.equal(options.audio[1].choose(), true);
    assert.deepEqual(
        audio.map((x) => x.enabled),
        [false, true]
    );
    assert.equal(text[1].mode, 'showing');
});
test('subtitle selection and Off preserve metadata track mode and audio', async () => {
    const { audio, text, video } = model();
    const options = nativeTrackOptions(video, () => true);
    assert.deepEqual(
        options.subtitles.map((x) => x.label),
        ['Off', 'en', 'fr']
    );
    assert.equal(options.subtitles[1].choose(), true);
    assert.deepEqual(
        text.map((x) => x.mode),
        ['showing', 'disabled', 'hidden']
    );
    assert.equal(options.subtitles[0].choose(), true);
    assert.deepEqual(
        text.map((x) => x.mode),
        ['disabled', 'disabled', 'hidden']
    );
    assert.equal(audio[0].enabled, true);
});
test('no fake tracks; retired owner or replaced track object cannot mutate another stream', async () => {
    assert.deepEqual(
        nativeTrackOptions({} as HTMLVideoElement, () => true),
        { audio: [], subtitles: [] }
    );
    const { audio, video } = model();
    let active = true;
    const options = nativeTrackOptions(video, () => active);
    active = false;
    assert.equal(options.audio[1].choose(), false);
    assert.deepEqual(
        audio.map((x) => x.enabled),
        [true, false]
    );
    active = true;
    audio[1] = { language: 'es', enabled: false };
    assert.equal(options.audio[1].choose(), false);
    assert.deepEqual(
        audio.map((x) => x.enabled),
        [true, false]
    );
});

test('a refused switch preserves the existing audio and subtitle selections', () => {
    const { audio, text, video } = model();
    Object.defineProperty(audio[1], 'enabled', {
        get: () => false,
        set: () => undefined,
    });
    Object.defineProperty(text[0], 'mode', {
        get: () => 'disabled',
        set: () => undefined,
    });
    const options = nativeTrackOptions(video, () => true);
    assert.equal(options.audio[1].choose(), false);
    assert.equal(audio[0].enabled, true);
    assert.equal(options.subtitles[1].choose(), false);
    assert.equal(text[1].mode, 'showing');
});

test('a decoder refusing to disable a track does not leave two tracks active or report Off', () => {
    const { audio, text, video } = model();
    Object.defineProperty(audio[0], 'enabled', {
        get: () => true,
        set: () => {
            throw new Error('Read-only track');
        },
    });
    Object.defineProperty(text[1], 'mode', {
        get: () => 'showing',
        set: () => undefined,
    });
    const options = nativeTrackOptions(video, () => true);
    assert.equal(options.audio[1].choose(), false);
    assert.equal(audio[1].enabled, false);
    assert.equal(options.subtitles[0].choose(), false);
    assert.equal(options.subtitles[1].choose(), false);
    assert.equal(text[0].mode, 'disabled');
});
