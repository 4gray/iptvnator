import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nativeTrackOptions } from '@iptvnator/tv/data-access';
import { NativeResumeAudio } from '@iptvnator/tv/data-access/native-media-tracks';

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

function resumeModel() {
    const audio = [
        { enabled: true, language: 'en' },
        { enabled: false, language: 'fr' },
    ];
    const media = {
        audioTracks: audio,
        src: 'https://fixture.invalid/movie.mp4',
        currentSrc: 'https://fixture.invalid/movie.mp4',
        getAttribute: () => 'movie.mp4',
        readyState: 4,
        paused: false,
        seeking: false,
        ended: false,
        muted: false,
        volume: 0.35,
    };
    const video = media as unknown as HTMLVideoElement;
    return { audio, media, video, guard: new NativeResumeAudio() };
}

test('explicit resume restores only the exact previously enabled audio track once after native playback confirms', () => {
    const { audio, media, video, guard } = resumeModel();
    audio[0].enabled = false;
    audio[1].enabled = true;
    media.paused = true;
    guard.arm(video);
    audio[1].enabled = false;
    assert.equal(guard.settle(video, false), false, 'paused before playing');
    media.paused = false;
    assert.equal(guard.settle(video, false), true);
    assert.deepEqual(
        audio.map((t) => t.enabled),
        [false, true]
    );
    audio[1].enabled = false;
    assert.equal(guard.settle(video, false), false, 'no repair loop');
    assert.equal(media.volume, 0.35);
    assert.equal(media.muted, false);
});

test('saved-position restore waits for the exact confirmed seek before repairing known native selection', () => {
    const { audio, media, video, guard } = resumeModel();
    guard.arm(video);
    media.seeking = true;
    audio[0].enabled = false;
    assert.equal(guard.settle(video, true), false);
    media.seeking = false;
    assert.equal(guard.settle(video, true), false, 'target unconfirmed');
    assert.equal(guard.settle(video, false), true);
    assert.deepEqual(
        audio.map((t) => t.enabled),
        [true, false]
    );
});

for (const scenario of [
    'muted',
    'zero-volume',
    'new-choice',
    'replaced-track',
    'stale-source',
    'cancelled',
    'ambiguous',
    'no-prior',
] as const) {
    test(`native resume audio never guesses or overrides ${scenario}`, () => {
        const { audio, media, video, guard } = resumeModel();
        if (scenario === 'ambiguous') audio[1].enabled = true;
        if (scenario === 'no-prior') audio[0].enabled = false;
        guard.arm(video);
        audio[0].enabled = false;
        audio[1].enabled = false;
        if (scenario === 'muted') media.muted = true;
        if (scenario === 'zero-volume') media.volume = 0;
        if (scenario === 'new-choice') audio[1].enabled = true;
        if (scenario === 'replaced-track')
            audio[0] = { enabled: false, language: 'en' };
        if (scenario === 'stale-source')
            media.currentSrc = 'https://fixture.invalid/other.mp4';
        if (scenario === 'cancelled') guard.cancel();
        assert.equal(guard.settle(video, false), false);
        assert.deepEqual(
            audio.map((t) => t.enabled),
            [false, scenario === 'new-choice']
        );
        assert.equal(media.muted, scenario === 'muted');
        assert.equal(media.volume, scenario === 'zero-volume' ? 0 : 0.35);
    });
}

test('a new native audio choice retires the old one-shot resume repair', () => {
    const { audio, video, guard } = resumeModel();
    guard.arm(video);
    audio[0].enabled = false;
    audio[1].enabled = true;
    assert.equal(guard.settle(video, false), false);
    audio[1].enabled = false;
    assert.equal(guard.settle(video, false), false);
    assert.deepEqual(
        audio.map((track) => track.enabled),
        [false, false]
    );
});
