import {
    LiveSubtitleSession,
    type LiveSubtitleSessionConfig,
    type LiveSubtitleView,
} from './live-subtitle-session';
import {
    FakeEngineSocket,
    FakeVideo,
    audioChunk,
    fakeAudioCodecs,
    initChunk,
} from './live-subtitles.spec-helpers';
import type {
    MediaSourceTap,
    MediaSourceTapChunk,
    MediaSourceTapListener,
} from './media-source-tap';

/** A tap that replays `buffered` to each new listener, like the real one. */
class FakeTap {
    source = true;
    buffered: MediaSourceTapChunk[] = [];
    subscriptions = 0;
    private listener: MediaSourceTapListener | null = null;

    subscribe(_video: unknown, listener: MediaSourceTapListener) {
        if (!this.source) {
            return null;
        }
        this.subscriptions += 1;
        this.listener = listener;
        for (const chunk of this.buffered) {
            listener(chunk);
        }
        return () => {
            this.listener = null;
        };
    }

    append(chunk: MediaSourceTapChunk): void {
        this.buffered.push(chunk);
        this.listener?.(chunk);
    }
}

function setup(config: Partial<LiveSubtitleSessionConfig> = {}) {
    const video = new FakeVideo();
    const tap = new FakeTap();
    const views: LiveSubtitleView[] = [];
    const start = () =>
        new LiveSubtitleSession({
            video: video.asVideo(),
            tap: tap as unknown as MediaSourceTap,
            engineUrl: 'ws://127.0.0.1:8765',
            sourceLanguage: 'auto',
            targetLanguage: 'en',
            isLive: () => false,
            leadSeconds: 0,
            onView: (view) => views.push(view),
            webSocket: FakeEngineSocket.asWebSocket(),
            codecs: fakeAudioCodecs().codecs,
            ...config,
        });
    const last = () => views[views.length - 1];
    return { video, tap, views, start, last };
}

const tick = (milliseconds = 100) => vi.advanceTimersByTime(milliseconds);

describe('LiveSubtitleSession', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        FakeEngineSocket.instances = [];
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it('goes from connecting to listening to showing cues at the playhead', () => {
        const { tap, video, start, last } = setup();
        const session = start();
        expect(last().status).toEqual({ kind: 'connecting' });
        FakeEngineSocket.last.open();
        tick();
        expect(last().status).toEqual({ kind: 'waiting' });

        tap.append(initChunk());
        tap.append(audioChunk(0, 2));
        tick(400);
        expect(last().status).toEqual({ kind: 'listening' });
        expect(FakeEngineSocket.last.audioTimes()[0]).toBeCloseTo(0, 2);

        FakeEngineSocket.last.message({
            type: 'cue',
            start: 1,
            end: 2,
            text: 'A line',
        });
        tick();
        expect(last()).toEqual({ text: null, status: { kind: 'running' } });
        video.currentTime = 1.2;
        tick();
        expect(last().text).toBe('A line');
        video.currentTime = 4;
        tick();
        expect(last().text).toBeNull();
        session.stop();
    });

    it('shows a phrase that arrives after the picture passed it, one after another', () => {
        const { video, start, last } = setup();
        const session = start();
        FakeEngineSocket.last.open();
        video.currentTime = 50;
        for (const text of ['first late line', 'second late line']) {
            FakeEngineSocket.last.message({
                type: 'cue',
                start: 45,
                end: 47,
                text,
            });
        }
        FakeEngineSocket.last.message({
            type: 'cue',
            start: 10,
            end: 12,
            text: 'far too late',
        });
        tick();
        expect(last().text).toBe('first late line');
        video.currentTime = 52.1;
        tick();
        expect(last().text).toBe('second late line');
        session.stop();
    });

    it('starts from the buffered audio around the playhead when turned on mid-film', () => {
        const { tap, video, start } = setup();
        tap.append(initChunk());
        tap.append(audioChunk(0, 30));
        tap.append(audioChunk(30, 30));
        video.currentTime = 40;
        const session = start();
        FakeEngineSocket.last.open();
        tick(400);
        const times = FakeEngineSocket.last.audioTimes();
        expect(times.length).toBeGreaterThan(0);
        expect(Math.min(...times)).toBeGreaterThan(38.5);
        expect(Math.min(...times)).toBeLessThan(39.5);
        session.stop();
    });

    it('starts again from the buffer after a seek', () => {
        const { tap, video, start, last } = setup();
        tap.append(initChunk());
        tap.append(audioChunk(0, 60));
        const session = start();
        FakeEngineSocket.last.open();
        tick(400);
        FakeEngineSocket.last.message({
            type: 'cue',
            start: 0,
            end: 60,
            text: 'before the seek',
        });
        tick();
        expect(last().text).toBe('before the seek');
        const sent = FakeEngineSocket.last.sent.length;

        video.currentTime = 30;
        video.dispatchEvent(new Event('seeking'));
        tick(400);
        expect(tap.subscriptions).toBe(2);
        // What was heard before stays on screen until it is heard again.
        expect(last().text).toBe('before the seek');
        const resent = FakeEngineSocket.last.audioTimes().slice(sent - 1);
        expect(Math.min(...resent)).toBeGreaterThan(28.5);
        session.stop();
    });

    it('reports an engine that is not there, keeps trying and catches up', () => {
        const { tap, start, last } = setup();
        tap.append(initChunk());
        tap.append(audioChunk(0, 10));
        const session = start();
        FakeEngineSocket.last.emit('error');
        tick();
        expect(last().status).toEqual({
            kind: 'problem',
            problem: 'engine-unreachable',
        });
        for (const delay of [2000, 5000, 10000, 20000, 20000]) {
            const before = FakeEngineSocket.instances.length;
            tick(delay);
            expect(FakeEngineSocket.instances.length).toBe(before + 1);
            FakeEngineSocket.last.emit('close');
        }
        tick(20000);
        FakeEngineSocket.last.open();
        tick(400);
        expect(last().status).toEqual({ kind: 'listening' });
        // What was buffered while the engine was away is sent again.
        expect(FakeEngineSocket.last.audioTimes()[0]).toBeCloseTo(0, 2);
        session.stop();
    });

    it('reports an engine error', () => {
        const { start, last } = setup();
        const session = start();
        FakeEngineSocket.last.open();
        FakeEngineSocket.last.message({ type: 'error', code: 'language' });
        tick();
        expect(last().status).toEqual({
            kind: 'problem',
            problem: 'engine-error',
        });
        session.stop();
    });

    it('reports a playback that has no Media Source', () => {
        const { tap, start, last } = setup();
        tap.source = false;
        const session = start();
        FakeEngineSocket.last.open();
        tick(3000);
        expect(last().status).toEqual({ kind: 'waiting' });
        tick(1500);
        expect(last().status).toEqual({
            kind: 'problem',
            problem: 'unsupported-source',
        });
        session.stop();
    });

    it('holds a live picture and reports the seconds left', () => {
        const { tap, video, start, last } = setup({
            isLive: () => true,
            leadSeconds: 12,
        });
        tap.append(initChunk());
        tap.append(audioChunk(0, 2));
        const session = start();
        FakeEngineSocket.last.open();
        tick(1300);
        expect(video.paused).toBe(true);
        const held = last().status;
        expect(held.kind).toBe('holding');
        expect(
            held.kind === 'holding' ? held.seconds : 0
        ).toBeGreaterThanOrEqual(10);
        tap.append(audioChunk(2, 11));
        tick(400);
        expect(video.paused).toBe(false);
        expect(last().status.kind).toBe('listening');
        session.stop();
    });

    it('lets go of everything on stop', () => {
        const { tap, video, start, views } = setup({
            isLive: () => true,
            leadSeconds: 12,
        });
        tap.append(initChunk());
        tap.append(audioChunk(0, 2));
        const session = start();
        FakeEngineSocket.last.open();
        tick(1300);
        expect(video.paused).toBe(true);
        session.stop();
        session.stop();
        expect(video.paused).toBe(false);
        expect(FakeEngineSocket.last.closed).toBe(true);
        const seen = views.length;
        tap.append(audioChunk(2, 2));
        video.dispatchEvent(new Event('seeking'));
        tick(1000);
        expect(views).toHaveLength(seen);
        expect(tap.subscriptions).toBe(1);
    });
});
