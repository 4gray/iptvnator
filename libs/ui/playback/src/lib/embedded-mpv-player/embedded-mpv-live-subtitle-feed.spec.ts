import type { EmbeddedMpvAudioAheadEvent } from '@iptvnator/shared/interfaces';
import {
    EmbeddedMpvLiveSubtitleFeed,
    type EmbeddedMpvLiveSubtitleBridge,
} from './embedded-mpv-live-subtitle-feed';

const ID = 'session-1';

function setup() {
    let listener: ((event: EmbeddedMpvAudioAheadEvent) => void) | null = null;
    const bridge = {
        setEmbeddedMpvAudioAhead: vi.fn(() => Promise.resolve()),
        setEmbeddedMpvPaused: vi.fn(() => Promise.resolve(null)),
        setEmbeddedMpvDucking: vi.fn(() => Promise.resolve()),
        onEmbeddedMpvAudioAhead: vi.fn((callback: typeof listener) => {
            listener = callback;
            return () => {
                listener = null;
            };
        }),
    };
    const feed = new EmbeddedMpvLiveSubtitleFeed(
        ID,
        bridge as unknown as EmbeddedMpvLiveSubtitleBridge,
        () => 1.3
    );
    const audio = vi.fn();
    const unavailable = vi.fn();
    feed.start(audio, unavailable);
    const seeks = vi.fn();
    const plays = vi.fn();
    feed.addEventListener('seeking', seeks);
    feed.addEventListener('play', plays);
    const clock = (positionSeconds: number, paused = false, speed = 1) =>
        listener?.({
            sessionId: ID,
            type: 'clock',
            positionSeconds,
            paused,
            speed,
        });
    return {
        bridge,
        feed,
        audio,
        unavailable,
        seeks,
        plays,
        clock,
        emit: (event: EmbeddedMpvAudioAheadEvent) => listener?.(event),
        listening: () => listener !== null,
    };
}

describe('EmbeddedMpvLiveSubtitleFeed', () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    it('hands out the samples with their media time', () => {
        const { emit, audio, feed, unavailable } = setup();
        expect(feed.endTime).toBeNull();
        const bytes = new Uint8Array(new Int16Array(16000).fill(-2).buffer);
        emit({ sessionId: ID, type: 'audio', mediaTime: 40, pcm: bytes });
        expect(audio).toHaveBeenCalledTimes(1);
        const frame = audio.mock.calls[0][0];
        expect(frame.mediaTime).toBe(40);
        expect(frame.pcm).toHaveLength(16000);
        expect(frame.pcm[15999]).toBe(-2);
        expect(feed.endTime).toBe(41);

        emit({ sessionId: 'other', type: 'unavailable' });
        expect(unavailable).not.toHaveBeenCalled();
        emit({ sessionId: ID, type: 'unavailable' });
        expect(unavailable).toHaveBeenCalledTimes(1);
    });

    it('lowers the sound of its session for a voice-over and reports the player volume', () => {
        const { bridge, feed } = setup();
        feed.duck(0.18);
        expect(bridge.setEmbeddedMpvDucking).toHaveBeenCalledWith(ID, 0.18);
        // mpv goes above 100%; the voice does not.
        expect(feed.volume).toBe(1);
    });

    it('says when the stream was loaded again', () => {
        const { emit, feed, unavailable } = setup();
        const emptied = vi.fn();
        feed.addEventListener('emptied', emptied);
        const bytes = new Uint8Array(new Int16Array(16000).buffer);
        emit({ sessionId: ID, type: 'audio', mediaTime: 40, pcm: bytes });
        emit({ sessionId: 'other', type: 'reloaded' });
        expect(emptied).not.toHaveBeenCalled();

        emit({ sessionId: ID, type: 'reloaded' });
        expect(emptied).toHaveBeenCalledTimes(1);
        // The clock may have started over: nothing is known to be ahead.
        expect(feed.endTime).toBeNull();
        expect(unavailable).not.toHaveBeenCalled();
    });

    it('runs its clock on between the reports', () => {
        const { clock, feed, seeks } = setup();
        expect(feed.currentTime).toBe(0);
        clock(100, false, 1.5);
        vi.advanceTimersByTime(2000);
        expect(feed.currentTime).toBeCloseTo(103);
        clock(103, true);
        vi.advanceTimersByTime(2000);
        expect(feed.currentTime).toBe(103);
        expect(feed.paused).toBe(true);
        expect(seeks).not.toHaveBeenCalled();
    });

    it('takes a jump of the position as a seek, not the first report', () => {
        const { clock, seeks } = setup();
        clock(600);
        vi.advanceTimersByTime(3000);
        clock(603);
        expect(seeks).not.toHaveBeenCalled();
        clock(20);
        expect(seeks).toHaveBeenCalledTimes(1);
    });

    it('reports a play of the viewer but no stale state after its own pause', () => {
        const { clock, feed, bridge, plays } = setup();
        clock(10);
        feed.pause();
        expect(bridge.setEmbeddedMpvPaused).toHaveBeenLastCalledWith(ID, true);
        // Read from mpv before the pause arrived there.
        clock(10.1, false);
        expect(feed.paused).toBe(true);
        expect(plays).not.toHaveBeenCalled();

        clock(10.1, true);
        vi.advanceTimersByTime(4000);
        clock(10.1, false);
        expect(feed.paused).toBe(false);
        expect(plays).toHaveBeenCalledTimes(1);
    });

    it('starts over on request and stops listening at the end', () => {
        const { feed, bridge, listening } = setup();
        expect(bridge.setEmbeddedMpvAudioAhead).toHaveBeenLastCalledWith(
            ID,
            true
        );
        feed.restart();
        expect(bridge.setEmbeddedMpvAudioAhead).toHaveBeenCalledTimes(2);
        feed.stop();
        expect(bridge.setEmbeddedMpvAudioAhead).toHaveBeenLastCalledWith(
            ID,
            false
        );
        expect(listening()).toBe(false);
    });
});
