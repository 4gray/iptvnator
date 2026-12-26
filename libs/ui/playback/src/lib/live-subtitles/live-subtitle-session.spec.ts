import {
    LiveSubtitleSession,
    type LiveSubtitleSessionConfig,
    type LiveSubtitleView,
} from './live-subtitle-session';
import type { LiveSubtitleFeed } from './live-subtitle-feed';
import type { LiveSubtitleAudioFrame } from './live-subtitle-pcm-stage';
import {
    FakeAudioContext,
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
            source: {
                video: video.asVideo(),
                tap: tap as unknown as MediaSourceTap,
            },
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
        FakeEngineSocket.last.message({
            type: 'cue',
            start: 45,
            end: 47,
            text: 'first late line',
        });
        FakeEngineSocket.last.message({
            type: 'cue',
            start: 47.2,
            end: 49,
            text: 'second late line',
        });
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

    it('listens to the element itself when a plain file plays, with lines after the speech', () => {
        const { tap, video, start, last } = setup({
            capture: (_video, onAudio) => {
                ears.onAudio = onAudio;
                return capture;
            },
            isLive: () => true,
            leadSeconds: 12,
        });
        const ears: { onAudio?: (frame: LiveSubtitleAudioFrame) => void } = {};
        const capture = {
            endTime: null as number | null,
            flushes: 0,
            reanchors: 0,
            stops: 0,
            flush() {
                this.flushes += 1;
            },
            reanchor() {
                this.reanchors += 1;
            },
            stop() {
                this.stops += 1;
            },
        };
        tap.source = false;
        video.currentSrc = 'http://localhost/film.mkv';
        video.currentTime = 30;
        const session = start();
        FakeEngineSocket.last.open();
        tick();
        expect(ears.onAudio).toBeDefined();
        capture.endTime = 31;
        ears.onAudio?.({ mediaTime: 30, pcm: new Int16Array(16000) });
        tick(400);
        // No hold although the stream is live: there is nothing to wait for.
        expect(video.pauses).toBe(0);
        expect(last().status).toEqual({ kind: 'listening', late: true });
        expect(FakeEngineSocket.last.audioTimes()).toEqual([30]);
        expect(capture.flushes).toBeGreaterThan(0);

        video.currentTime = 36;
        FakeEngineSocket.last.message({
            type: 'cue',
            start: 30,
            end: 33,
            text: 'a line after the speech',
        });
        tick();
        expect(last().text).toBe('a line after the speech');

        // Back to the phrase: its cue is in place, and hearing it again
        // does not show it a second time.
        video.currentTime = 30.5;
        video.dispatchEvent(new Event('seeking'));
        expect(capture.reanchors).toBe(1);
        tick();
        expect(last().text).toBe('a line after the speech');
        video.currentTime = 36;
        FakeEngineSocket.last.message({
            type: 'cue',
            start: 30.1,
            end: 33,
            text: 'a line after the speech',
        });
        tick();
        expect(last().text).toBeNull();
        session.stop();
        expect(capture.stops).toBe(1);
    });

    it('asks the host to reload a plain file whose sound may not be read', () => {
        const reloads = { asked: 0, allow: true };
        const { tap, video, start, last } = setup({
            capture: () => 'cross-origin',
            reloadReadable: () => {
                reloads.asked += 1;
                return reloads.allow;
            },
        });
        tap.source = false;
        video.currentSrc = 'http://localhost/film.mp4';
        const session = start();
        FakeEngineSocket.last.open();
        tick(2000);
        expect(reloads.asked).toBe(1);
        expect(last().status.kind).toBe('waiting');
        // The reload never came: say so instead of waiting for ever.
        tick(15_000);
        expect(last().status).toEqual({
            kind: 'problem',
            problem: 'unsupported-source',
        });
        session.stop();

        reloads.allow = false;
        const refused = setup({
            capture: () => 'cross-origin',
            reloadReadable: () => false,
        });
        refused.tap.source = false;
        refused.video.currentSrc = 'http://localhost/film.mp4';
        const second = refused.start();
        FakeEngineSocket.last.open();
        tick(200);
        expect(refused.last().status).toEqual({
            kind: 'problem',
            problem: 'unsupported-source',
        });
        second.stop();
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

    it('takes the sound from a feed, and all of it again after a lost engine', () => {
        const player = new FakeVideo();
        const heard: Parameters<LiveSubtitleFeed['start']>[] = [];
        const feed = Object.assign(player, {
            endTime: 6,
            start: (...listeners: Parameters<LiveSubtitleFeed['start']>) =>
                void heard.push(listeners),
            restart: vi.fn(),
            stop: vi.fn(),
        });
        const { start, last } = setup({
            source: { feed: feed as unknown as LiveSubtitleFeed },
        });
        const session = start();
        FakeEngineSocket.last.open();
        const second = new Int16Array(16000);
        const [[hear, refuse]] = heard;
        hear({ mediaTime: 5, pcm: second });
        tick();
        expect(FakeEngineSocket.last.audioTimes()).toEqual([5]);
        expect(last().status).toEqual({ kind: 'listening' });

        // A seek needs nothing: the feed follows it by itself.
        player.dispatchEvent(new Event('seeking'));
        expect(feed.restart).not.toHaveBeenCalled();
        FakeEngineSocket.last.emit('close');
        tick(2100);
        FakeEngineSocket.last.open();
        expect(feed.restart).toHaveBeenCalledTimes(1);

        refuse();
        tick();
        expect(last().status).toEqual({
            kind: 'problem',
            problem: 'unsupported-source',
        });
        session.stop();
        expect(feed.stop).toHaveBeenCalledTimes(1);
    });

    it('drops the lines of a feed whose stream was loaded again', () => {
        const player = new FakeVideo();
        const heard: Parameters<LiveSubtitleFeed['start']>[] = [];
        const feed = Object.assign(player, {
            endTime: 30,
            start: (...listeners: Parameters<LiveSubtitleFeed['start']>) =>
                void heard.push(listeners),
            restart: vi.fn(),
            stop: vi.fn(),
        });
        const { start, last } = setup({
            source: { feed: feed as unknown as LiveSubtitleFeed },
        });
        const session = start();
        FakeEngineSocket.last.open();
        const [[hear, refuse]] = heard;
        player.currentTime = 20;
        hear({ mediaTime: 20, pcm: new Int16Array(16000) });
        FakeEngineSocket.last.message({
            type: 'cue',
            start: 25,
            end: 27,
            text: 'Before the reconnect',
        });
        refuse();
        tick();
        expect(last().status.kind).toBe('problem');

        // The stream comes back and counts its time from zero: the line
        // kept for second 25 belongs to the old clock.
        player.currentTime = 0;
        player.dispatchEvent(new Event('emptied'));
        tick();
        expect(last().status.kind).not.toBe('problem');
        player.currentTime = 25.5;
        tick();
        expect(last().text).toBeNull();

        // The phrase the break cut off is answered late, with its time on
        // the old clock, which the new one has not reached.
        player.currentTime = 1;
        hear({ mediaTime: 0, pcm: new Int16Array(32000) });
        FakeEngineSocket.last.message({
            type: 'cue',
            start: 28,
            end: 30,
            text: 'Cut off by the reconnect',
        });
        FakeEngineSocket.last.message({
            type: 'cue',
            start: 1.5,
            end: 3,
            text: 'After the reconnect',
        });
        player.currentTime = 28.5;
        tick();
        expect(last().text).toBeNull();
        player.currentTime = 2;
        tick();
        expect(last().text).toBe('After the reconnect');
        session.stop();
    });

    it('speaks the lines of the engine over the lowered programme and follows a seek', () => {
        const context = new FakeAudioContext();
        const { video, tap, start } = setup({
            voice: true,
            audioContext: context.asContext(),
        });
        video.volume = 0.5;
        tap.append(initChunk());
        const session = start();
        const socket = FakeEngineSocket.last;
        socket.open();
        expect(JSON.parse(socket.sent[0] as string)).toMatchObject({
            voice: true,
        });

        socket.emit('message', { data: spokenLine(2, 4, 22050, 44100) });
        socket.emit('message', { data: spokenLine(30, 32, 22050, 22050) });
        tick();
        expect(context.sources).toHaveLength(0);

        video.currentTime = 2;
        tick();
        expect(context.sources).toHaveLength(1);
        expect(context.sources[0].seconds).toBe(2);
        expect(video.volume).toBeCloseTo(0.09);
        expect(context.gain.value).toBe(0.5);

        video.currentTime = 30;
        video.dispatchEvent(new Event('seeking'));
        expect(context.sources[0].stopped).toBe(true);
        expect(video.volume).toBe(0.5);
        tick();
        expect(context.sources).toHaveLength(2);

        session.stop();
        expect(context.sources[1].stopped).toBe(true);
        expect(video.volume).toBe(0.5);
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

/** A voice message of the engine: `samples` of silence for a phrase. */
function spokenLine(
    start: number,
    end: number,
    sampleRate: number,
    samples: number
): ArrayBuffer {
    const buffer = new ArrayBuffer(24 + samples * 2);
    const view = new DataView(buffer);
    view.setFloat64(0, start, true);
    view.setFloat64(8, end, true);
    view.setUint32(16, sampleRate, true);
    return buffer;
}
