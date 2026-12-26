import { ReadableStream as NodeReadableStream } from 'node:stream/web';
import {
    type LiveSubtitleCaptureEnvironment,
    startCaptureWith,
} from './live-subtitle-element-capture';
import type { LiveSubtitleAudioFrame } from './live-subtitle-pcm-stage';
import { FakeVideo } from './live-subtitles.spec-helpers';

const RATE = 48000;

function block(seconds: number) {
    return {
        numberOfFrames: Math.round(seconds * RATE),
        numberOfChannels: 2,
        sampleRate: RATE,
        copyTo: (target: Float32Array) => target.fill(0.25),
        closed: false,
        close() {
            this.closed = true;
        },
    };
}

function setup(options: { capture?: () => never; noAudio?: boolean } = {}) {
    const video = new FakeVideo() as FakeVideo & {
        playbackRate: number;
        captureStream: () => void;
    };
    video.playbackRate = 1;
    video.captureStream = () => undefined;
    const frames: LiveSubtitleAudioFrame[] = [];
    const state = { now: 1000, stopped: 0, cancelled: 0 };
    let push: (value: ReturnType<typeof block>) => void = () => undefined;
    const environment: LiveSubtitleCaptureEnvironment = {
        captureStream: () => {
            options.capture?.();
            return {
                getAudioTracks: () =>
                    options.noAudio
                        ? []
                        : [{ kind: 'audio', stop: () => (state.stopped += 1) }],
            };
        },
        // jsdom has no streams; Node's are the same API.
        readTrack: () =>
            new NodeReadableStream({
                start(controller) {
                    push = (value) => controller.enqueue(value);
                },
                cancel() {
                    state.cancelled += 1;
                },
            }) as unknown as ReturnType<
                LiveSubtitleCaptureEnvironment['readTrack']
            >,
        now: () => state.now,
    };
    const capture = startCaptureWith(environment, video.asVideo(), (frame) =>
        frames.push(frame)
    );
    /** Plays `seconds` of sound: the playhead and the clock move with it. */
    const play = async (seconds: number) => {
        video.currentTime += seconds;
        state.now += seconds * 1000;
        const played = block(seconds);
        push(played);
        await new Promise((resolve) => setTimeout(resolve, 0));
        return played;
    };
    return { video, frames, state, capture, play };
}

describe('startCaptureWith', () => {
    it('hands on what the element plays, timed by its playhead', async () => {
        const { video, frames, capture, play } = setup();
        video.currentTime = 120;
        for (let index = 0; index < 10; index += 1) {
            const played = await play(0.1);
            expect(played.closed).toBe(true);
        }
        if (typeof capture !== 'object') {
            throw new Error('capture did not start');
        }
        capture.flush();
        expect(frames.length).toBeGreaterThan(1);
        expect(frames[0].mediaTime).toBeCloseTo(120, 1);
        const samples = frames.reduce(
            (sum, frame) => sum + frame.pcm.length,
            0
        );
        expect(samples / 16000).toBeCloseTo(1, 1);
        expect(capture.endTime).toBeCloseTo(121, 1);
        // Stereo 0.25 mixes down to mono 0.25.
        expect(frames[1].pcm[100]).toBeGreaterThan(7000);
    });

    it('starts a new run after a pause and after a jump of the playhead', async () => {
        const { video, frames, state, capture, play } = setup();
        await play(0.5);
        await play(0.5);
        // Paused for ten seconds: the playhead stays, the clock does not.
        state.now += 10_000;
        await play(0.5);
        await play(0.5);
        // A seek: the next sound belongs to another place in the film.
        video.currentTime = 600;
        if (typeof capture !== 'object') {
            throw new Error('capture did not start');
        }
        capture.reanchor();
        await play(0.5);
        await play(0.5);
        capture.flush();
        const starts = frames.map((frame) => frame.mediaTime);
        expect(starts[0]).toBeCloseTo(0, 1);
        expect(starts.some((time) => Math.abs(time - 1) < 0.05)).toBe(true);
        expect(starts.some((time) => Math.abs(time - 600) < 0.05)).toBe(true);
        expect(Math.max(...starts)).toBeLessThan(601);
    });

    it('follows the playhead again when the sound drifts away from it', async () => {
        const { video, frames, capture, play } = setup();
        await play(0.5);
        video.currentTime += 30;
        await play(0.5);
        if (typeof capture !== 'object') {
            throw new Error('capture did not start');
        }
        capture.flush();
        expect(frames[frames.length - 1].mediaTime).toBeCloseTo(30.5, 1);
    });

    it('reports media that was loaded without permission to read it', () => {
        const { capture } = setup({
            capture: () => {
                throw new DOMException('cross-origin data', 'SecurityError');
            },
        });
        expect(capture).toBe('cross-origin');
    });

    it('reports what it cannot capture', () => {
        expect(setup({ noAudio: true }).capture).toBe('unsupported');
        expect(
            setup({
                capture: () => {
                    throw new DOMException('no', 'NotSupportedError');
                },
            }).capture
        ).toBe('unsupported');
        const video = new FakeVideo();
        expect(startCaptureWith(null, video.asVideo(), () => undefined)).toBe(
            'unsupported'
        );
    });

    it('lets go of the track when stopped', async () => {
        const { frames, state, capture, play } = setup();
        await play(0.1);
        if (typeof capture !== 'object') {
            throw new Error('capture did not start');
        }
        capture.stop();
        capture.stop();
        await play(0.5).catch(() => undefined);
        expect(state.stopped).toBe(1);
        expect(state.cancelled).toBe(1);
        expect(frames).toHaveLength(0);
    });
});
