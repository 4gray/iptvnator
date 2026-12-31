import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import {
    MediaTracks,
    mediaTrackOptions,
    nameTracks,
    sourceTracks,
} from '@iptvnator/tv/data-access';

type Call = { method: string; params: Record<string, unknown> };

function tv(saved?: unknown) {
    const dom = new JSDOM('<video></video>', { url: 'https://tv.example' });
    if (saved)
        dom.window.localStorage.setItem(
            'iptvnator.tv.subtitles',
            JSON.stringify(saved)
        );
    const calls: Call[] = [];
    let report: (reply: unknown) => void = () => undefined;
    /** Answers held back until released, to answer calls out of step. */
    const held: ((accepted: boolean) => void)[] = [];
    const hold = new Set<string>();
    /** Methods this TV refuses, and those it never answers. */
    const refuses = new Set<string>();
    const ignores = new Set<string>();
    class Bridge {
        onservicecallback: (text: string) => void = () => undefined;
        cancel() {
            return undefined;
        }
        call(uri: string, args: string) {
            const method = uri.split('/').pop() ?? '';
            calls.push({ method, params: JSON.parse(args) });
            if (method === 'subscribe')
                report = (reply) =>
                    this.onservicecallback(JSON.stringify(reply));
            else if (hold.has(method))
                held.push((returnValue) =>
                    this.onservicecallback(JSON.stringify({ returnValue }))
                );
            else if (!ignores.has(method))
                this.onservicecallback(
                    JSON.stringify({ returnValue: !refuses.has(method) })
                );
        }
    }
    Object.assign(dom.window, { PalmServiceBridge: Bridge });
    Object.assign(globalThis, {
        window: dom.window,
        localStorage: dom.window.localStorage,
    });
    const video = dom.window.document.querySelector(
        'video'
    ) as HTMLVideoElement;
    Object.defineProperty(video, 'paused', { value: false });
    Object.defineProperty(video, 'seeking', { value: false });
    const fire = (name: string) =>
        video.dispatchEvent(new dom.window.Event(name));
    return {
        video: video as HTMLVideoElement & { mediaId?: string },
        calls,
        refuses,
        ignores,
        hold,
        held,
        fire,
        report: (reply: unknown) => report(reply),
        of: (method: string) =>
            calls.filter((c) => c.method === method).map((c) => c.params),
    };
}
const stream = (...languages: string[]) => ({
    sourceInfo: {
        programInfo: [
            {
                videoTrackInfo: [{}],
                audioTrackInfo: [
                    { language: 'eng', codec: 'aac', channels: 2 },
                ],
                subtitleTrackInfo: languages.map((language) => ({ language })),
            },
        ],
    },
});

test('tracks are named by language, with repeats and unknowns numbered', () => {
    assert.deepEqual(
        nameTracks(['eng', 'ara', 'eng', '(null)', 'und', '']).map(
            (track) => track.label
        ),
        ['English', 'Arabic', 'English 2', 'Track 4', 'Track 5', 'Track 6']
    );
});

test('the empty placeholder and an empty subtitle list are understood', () => {
    assert.equal(sourceTracks(undefined), undefined);
    assert.equal(
        sourceTracks({ sourceInfo: { programInfo: [{ numAudioTracks: 0 }] } }),
        undefined
    );
    const tracks = sourceTracks({
        sourceInfo: {
            programInfo: [
                {
                    videoTrackInfo: [{}],
                    audioTrackInfo: [
                        { language: 'eng', codec: 'ac3', channels: 6 },
                    ],
                    subtitleTrackInfo: '',
                },
            ],
        },
    });
    assert.deepEqual(tracks?.subtitles, []);
    assert.equal(tracks?.audio[0].label, 'English · AC3 5.1');
});

test('the saved language is chosen again for the next title', async (t) => {
    t.mock.timers.enable({ apis: ['setInterval', 'setTimeout', 'Date'] });
    const { video, fire, report, of } = tv({ on: true, language: 'ara' });
    const tracks = new MediaTracks(video, () => undefined);
    fire('loadstart');
    video.mediaId = '<invalid mediaId>';
    t.mock.timers.tick(200);
    assert.deepEqual(of('subscribe'), []);
    video.mediaId = '_one';
    t.mock.timers.tick(50);
    assert.deepEqual(of('subscribe'), [{ mediaId: '_one', subscribe: true }]);
    report(stream('eng', 'ara'));
    assert.equal(tracks.subtitle, 1);
    fire('playing');
    t.mock.timers.tick(500);
    t.mock.timers.tick(500);
    assert.deepEqual(of('selectTrack'), [
        { mediaId: '_one', type: 'text', index: 1 },
    ]);

    // A repeated report must not undo the viewer's own pick.
    tracks.selectSubtitle(0);
    report(stream('eng', 'ara', 'eng'));
    assert.equal(tracks.subtitle, 0);
    tracks.selectAudio(0);
    assert.deepEqual(of('selectTrack').pop(), {
        mediaId: '_one',
        type: 'audio',
        index: 0,
    });

    // The previous stream's ID lingers on the element after a switch.
    fire('emptied');
    fire('loadstart');
    t.mock.timers.tick(200);
    assert.equal(of('subscribe').length, 1);
    assert.deepEqual(tracks.subtitles, []);
    video.mediaId = '_two';
    t.mock.timers.tick(50);
    assert.equal(of('subscribe').length, 2);
    tracks.dispose();
});

test('subtitles stay off until chosen, and HLS never switches between captions', async (t) => {
    t.mock.timers.enable({ apis: ['setInterval', 'setTimeout', 'Date'] });
    const { video, fire, report, of } = tv();
    video.appendChild(video.ownerDocument.createElement('source'));
    const tracks = new MediaTracks(video, () => undefined);
    fire('loadstart');
    video.mediaId = '_hls';
    t.mock.timers.tick(50);
    report(stream('eng', 'ger'));
    fire('playing');
    t.mock.timers.tick(500);
    t.mock.timers.tick(500);
    assert.deepEqual(of('setSubtitleEnable').pop(), {
        mediaId: '_hls',
        enable: false,
    });
    assert.equal(tracks.subtitles.length, 1);
    tracks.selectSubtitle(0);
    t.mock.timers.tick(500);
    t.mock.timers.tick(500);
    assert.equal(of('setSubtitleEnable').pop()?.enable, true);
    assert.deepEqual(of('selectTrack'), []);
    tracks.dispose();
});

test('a refused choice is reported, and a refused audio track can be tried again', (t) => {
    t.mock.timers.enable({ apis: ['setInterval', 'setTimeout', 'Date'] });
    const { video, fire, report, of, refuses, ignores } = tv();
    const tracks = new MediaTracks(video, () => undefined);
    fire('loadstart');
    video.mediaId = '_one';
    t.mock.timers.tick(50);
    assert.equal(tracks.listed, false);

    // Turning off subtitles that were never on is not the viewer's problem.
    refuses.add('setSubtitleEnable');
    report(stream('eng'));
    assert.equal(tracks.listed, true);
    fire('playing');
    t.mock.timers.tick(500);
    assert.equal(tracks.refused, false);

    refuses.add('selectTrack');
    tracks.selectAudio(0);
    assert.equal(tracks.refused, true);
    assert.equal(tracks.audioTrack, undefined);
    refuses.clear();
    tracks.selectAudio(0);
    assert.equal(tracks.refused, false);
    assert.equal(tracks.audioTrack, 0);
    assert.equal(of('selectTrack').length, 2);

    // No answer says nothing about the picture, so the choice stays.
    ignores.add('setSubtitleSync');
    tracks.setDelay(250);
    t.mock.timers.tick(5000);
    assert.equal(tracks.refused, false);
    assert.equal(tracks.delay, 250);
    tracks.dispose();
});

test('Off returns to the subtitles still on screen when the TV refuses it', (t) => {
    t.mock.timers.enable({ apis: ['setInterval', 'setTimeout', 'Date'] });
    const { video, fire, report, refuses } = tv();
    const tracks = new MediaTracks(video, () => undefined);
    fire('loadstart');
    video.mediaId = '_one';
    t.mock.timers.tick(50);
    report(stream('eng', 'ara'));
    tracks.selectSubtitle(1);
    t.mock.timers.tick(500);

    refuses.add('setSubtitleEnable');
    tracks.selectSubtitle();
    assert.equal(tracks.subtitle, 1);
    assert.equal(tracks.refused, true);
    refuses.clear();
    tracks.selectSubtitle();
    assert.equal(tracks.subtitle, undefined);
    assert.equal(tracks.refused, false);
    tracks.dispose();
});

test('a refused subtitle language returns to the one still on screen', (t) => {
    t.mock.timers.enable({ apis: ['setInterval', 'setTimeout', 'Date'] });
    const { video, fire, report, refuses } = tv();
    const tracks = new MediaTracks(video, () => undefined);
    fire('loadstart');
    video.mediaId = '_one';
    t.mock.timers.tick(50);
    report(stream('eng', 'deu'));
    tracks.selectSubtitle(0);
    t.mock.timers.tick(500);
    assert.equal(tracks.subtitle, 0);

    refuses.add('selectTrack');
    tracks.selectSubtitle(1);
    t.mock.timers.tick(500);
    assert.equal(tracks.refused, true);
    assert.equal(tracks.subtitle, 0);
    tracks.dispose();
});

test('two refused audio switches return to the track that plays', (t) => {
    t.mock.timers.enable({ apis: ['setInterval', 'setTimeout', 'Date'] });
    const { video, fire, report, hold, held } = tv();
    const tracks = new MediaTracks(video, () => undefined);
    fire('loadstart');
    video.mediaId = '_one';
    t.mock.timers.tick(50);
    report(stream('eng'));
    tracks.selectAudio(0);

    hold.add('selectTrack');
    tracks.selectAudio(1);
    tracks.selectAudio(2);
    held[0](false);
    assert.equal(tracks.audioTrack, 2);
    assert.equal(tracks.refused, false);
    held[1](false);
    assert.equal(tracks.audioTrack, 0);
    assert.equal(tracks.refused, true);
    tracks.dispose();
});

test('tracks the TV lists become rows of the shared track chooser', () => {
    const chosen: (number | undefined)[] = [];
    const tracks = {
        listed: false,
        audio: nameTracks(['eng', 'ger']),
        subtitles: nameTracks(['eng', 'ara']),
        audioTrack: undefined as number | undefined,
        subtitle: 1 as number | undefined,
        selectAudio: (index: number) => void (tracks.audioTrack = index),
        selectSubtitle: (index?: number) => {
            chosen.push(index);
            tracks.subtitle = index;
        },
    };
    const options = () => mediaTrackOptions(tracks as unknown as MediaTracks);
    // Before the TV answers, the chooser keeps the element's own lists.
    assert.equal(options(), undefined);
    tracks.listed = true;
    assert.deepEqual(
        options()?.subtitles.map(({ label, selected }) => [label, selected]),
        [
            ['Off', false],
            [tracks.subtitles[0].label, false],
            [tracks.subtitles[1].label, true],
        ]
    );
    assert.equal(options()?.subtitles[0].choose(), true);
    assert.deepEqual(chosen, [undefined]);
    assert.equal(options()?.subtitles[0].selected, true);
    // The TV does not say which audio track it started.
    assert.deepEqual(
        options()?.audio.map(({ selected }) => selected),
        [false, false]
    );
    options()?.audio[1].choose();
    assert.equal(options()?.audio[1].selected, true);
    tracks.audio = nameTracks(['eng']);
    assert.deepEqual(options()?.audio, []);
});
