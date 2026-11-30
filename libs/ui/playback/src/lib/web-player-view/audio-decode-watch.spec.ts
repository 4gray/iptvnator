import { AUDIO_DECODE_SAMPLE_MS, AudioDecodeWatch } from './audio-decode-watch';

interface FakeVideoState {
    currentSrc: string;
    currentTime: number;
    paused: boolean;
    seeking: boolean;
    webkitAudioDecodedByteCount?: number;
    webkitVideoDecodedByteCount?: number;
}

function createHost(state: FakeVideoState): HTMLElement {
    const host = document.createElement('div');
    const video = document.createElement('video');
    for (const key of Object.keys(state) as (keyof FakeVideoState)[]) {
        Object.defineProperty(video, key, { get: () => state[key] });
    }
    host.appendChild(video);
    return host;
}

function playingState(overrides: Partial<FakeVideoState> = {}): FakeVideoState {
    return {
        currentSrc: 'https://media.example/episode.mkv',
        currentTime: 0,
        paused: false,
        seeking: false,
        webkitAudioDecodedByteCount: 0,
        webkitVideoDecodedByteCount: 80_000,
        ...overrides,
    };
}

/** Advances media time by one second per sample, as real playback does. */
function play(state: FakeVideoState, seconds: number): void {
    for (let i = 0; i < seconds; i++) {
        state.currentTime += AUDIO_DECODE_SAMPLE_MS / 1000;
        jest.advanceTimersByTime(AUDIO_DECODE_SAMPLE_MS);
    }
}

describe('AudioDecodeWatch', () => {
    let watch: AudioDecodeWatch | undefined;

    beforeEach(() => jest.useFakeTimers());

    afterEach(() => {
        watch?.stop();
        jest.useRealTimers();
    });

    it('reports a source whose video decodes without audio once', () => {
        const state = playingState();
        const onNoAudio = jest.fn();
        watch = new AudioDecodeWatch(createHost(state), onNoAudio);

        play(state, 3);
        expect(onNoAudio).not.toHaveBeenCalled();

        play(state, 10);
        expect(onNoAudio).toHaveBeenCalledTimes(1);
    });

    it('never reports a source that decodes audio', () => {
        const state = playingState({ webkitAudioDecodedByteCount: 4096 });
        const onNoAudio = jest.fn();
        watch = new AudioDecodeWatch(createHost(state), onNoAudio);

        play(state, 10);

        expect(onNoAudio).not.toHaveBeenCalled();
    });

    it('counts neither paused time nor seek jumps as playback', () => {
        const state = playingState({ paused: true });
        const onNoAudio = jest.fn();
        watch = new AudioDecodeWatch(createHost(state), onNoAudio);

        play(state, 10);
        state.paused = false;
        state.currentTime += 600;
        jest.advanceTimersByTime(AUDIO_DECODE_SAMPLE_MS);
        play(state, 3);

        expect(onNoAudio).not.toHaveBeenCalled();
    });

    it('starts over when the element switches to another source', () => {
        const state = playingState();
        const onNoAudio = jest.fn();
        watch = new AudioDecodeWatch(createHost(state), onNoAudio);

        play(state, 6);
        state.currentSrc = 'https://media.example/next.mkv';
        state.currentTime = 0;
        play(state, 3);
        expect(onNoAudio).toHaveBeenCalledTimes(1);

        play(state, 3);
        expect(onNoAudio).toHaveBeenCalledTimes(2);
    });

    it('reports the end of a source when it changes or unloads', () => {
        const state = playingState();
        const onSourceEnd = jest.fn();
        watch = new AudioDecodeWatch(createHost(state), jest.fn(), onSourceEnd);

        play(state, 2);
        expect(onSourceEnd).not.toHaveBeenCalled();

        state.currentSrc = 'https://media.example/next.mkv';
        play(state, 1);
        expect(onSourceEnd).toHaveBeenCalledTimes(1);

        state.currentSrc = '';
        play(state, 2);
        expect(onSourceEnd).toHaveBeenCalledTimes(2);
    });

    it('stops in a browser without decode counters', () => {
        const state = playingState({
            webkitAudioDecodedByteCount: undefined,
            webkitVideoDecodedByteCount: undefined,
        });
        const onNoAudio = jest.fn();
        watch = new AudioDecodeWatch(createHost(state), onNoAudio);

        play(state, 1);

        expect(jest.getTimerCount()).toBe(0);
        expect(onNoAudio).not.toHaveBeenCalled();
    });

    it('keeps waiting while the engine has no loaded video yet', () => {
        const host = document.createElement('div');
        const onNoAudio = jest.fn();
        watch = new AudioDecodeWatch(host, onNoAudio);

        jest.advanceTimersByTime(AUDIO_DECODE_SAMPLE_MS * 3);
        const state = playingState();
        const video = createHost(state).querySelector('video');
        host.appendChild(video as HTMLVideoElement);
        play(state, 6);

        expect(onNoAudio).toHaveBeenCalledTimes(1);
        expect(jest.getTimerCount()).toBe(1);
    });
});
