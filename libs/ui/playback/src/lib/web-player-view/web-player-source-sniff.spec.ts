import { Component, Injector, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
    PlaybackDiagnosticCode,
    PlaybackDiagnosticSource,
    type PlaybackDiagnostic,
} from '@iptvnator/playback/util';
import {
    VideoPlayer,
    type ResolvedPortalPlayback,
} from '@iptvnator/shared/interfaces';
import {
    type StreamHead,
    type StreamHeadReader,
    WebPlayerSourceSniff,
} from './web-player-source-sniff';

@Component({ template: '' })
class Host {}

const encode = (value: string) => new TextEncoder().encode(value);
const HLS: StreamHead = { head: encode('#EXTM3U\n#EXT-X-VERSION:3\n') };
const MP4: StreamHead = {
    head: new Uint8Array([0, 0, 0, 32, ...encode('ftypisom'), 0, 0, 0, 0]),
};
const TS: StreamHead = {
    head: (() => {
        const bytes = new Uint8Array(188 * 3);
        bytes[0] = bytes[188] = bytes[376] = 0x47;
        return bytes;
    })(),
};

const REFUSED: StreamHead = { connectionLimitReached: true };

const failure: PlaybackDiagnostic = {
    code: PlaybackDiagnosticCode.UnsupportedContainer,
    source: PlaybackDiagnosticSource.MpegTs,
    sourceUrl: '',
    container: 'mp2t',
    player: 'html5',
    audioCodecs: [],
    videoCodecs: [],
};
const source: ResolvedPortalPlayback = {
    streamUrl: 'https://fixture.test/live/user/pass/1001',
    title: 'Fixture',
    isLive: true,
    userAgent: 'fixture',
};

describe('WebPlayerSourceSniff', () => {
    const playback = signal<ResolvedPortalPlayback | null>(source);
    const sessionKey = signal('playlist-a/channel-1');
    const player = signal(VideoPlayer.Html5Player);
    const intent = signal(0);
    let answer: StreamHead | null;
    let readHead: jest.Mock<
        ReturnType<StreamHeadReader>,
        Parameters<StreamHeadReader>
    >;
    const upstreamPending = signal(false);
    const upstream = {
        playback,
        pending: upstreamPending,
        started: jest.fn(),
        tryFallback: jest.fn((_issue: PlaybackDiagnostic) => false),
    };
    const report = jest.fn();
    let controller: WebPlayerSourceSniff;
    let fixture: ReturnType<typeof TestBed.createComponent<Host>>;

    function create(reader: StreamHeadReader | null = readHead) {
        controller?.destroy();
        controller = new WebPlayerSourceSniff({
            upstream,
            sessionKey,
            player,
            intent,
            readHead: reader,
            injector: fixture.debugElement.injector.get(Injector),
        });
    }

    beforeEach(() => {
        playback.set({ ...source });
        sessionKey.set('playlist-a/channel-1');
        player.set(VideoPlayer.Html5Player);
        intent.set(0);
        upstreamPending.set(false);
        upstream.started.mockClear();
        report.mockClear();
        upstream.tryFallback.mockReset().mockReturnValue(false);
        answer = HLS;
        readHead = jest.fn(
            async (_playback: ResolvedPortalPlayback, _signal: AbortSignal) =>
                answer
        );
        fixture = TestBed.createComponent(Host);
        create();
        fixture.detectChanges();
    });
    afterEach(() => {
        controller.destroy();
        fixture.destroy();
    });

    async function render() {
        fixture.detectChanges();
        await fixture.whenStable();
        await Promise.resolve();
        await Promise.resolve();
        fixture.detectChanges();
    }

    it('lets the live Auto stage handle a failure first', () => {
        upstream.tryFallback.mockReturnValue(true);
        expect(controller.tryRecover(failure)).toBe(true);
        expect(upstream.tryFallback).toHaveBeenCalledWith(failure);
        expect(controller.pending()).toBe(false);
    });

    it('keeps the failed player mounted while reading and forwards started', () => {
        expect(controller.busy()).toBe(false);
        upstreamPending.set(true);
        expect(controller.busy()).toBe(true);
        upstreamPending.set(false);
        controller.tryRecover(failure);
        expect(controller.pending()).toBe(true);
        expect(controller.busy()).toBe(false);
        controller.started();
        expect(upstream.started).toHaveBeenCalled();
    });

    it('stops reading when its host is destroyed', async () => {
        let seen: AbortSignal | undefined;
        readHead.mockImplementationOnce(async (_playback, signal) => {
            seen = signal;
            return new Promise(() => undefined);
        });
        controller.tryRecover(failure);
        await render();
        fixture.destroy();
        expect(seen?.aborted).toBe(true);
        fixture = TestBed.createComponent(Host);
        create();
    });

    it('keeps the URL-chosen engine until a failure', () => {
        expect(controller.playback()).toBe(playback());
        expect(controller.sourceKind()).toBeNull();
        expect(readHead).not.toHaveBeenCalled();
    });

    it('restarts an extensionless HLS stream with the HLS engine (#1959)', async () => {
        expect(controller.tryRecover(failure)).toBe('deferred');
        expect(controller.pending()).toBe(true);
        expect(readHead).toHaveBeenCalledTimes(1);
        // The engine repeats its error while the stream is read.
        expect(controller.tryRecover(failure, report)).toBe('deferred');
        await render();
        expect(report).not.toHaveBeenCalled();
        expect(readHead).toHaveBeenCalledTimes(1);
        expect(readHead.mock.calls[0][0]).toBe(playback());
        expect(controller.pending()).toBe(false);
        expect(controller.playback()).toEqual({ ...source, sourceKind: 'hls' });
    });

    it('restarts an output_format=mp4 stream with the native element (#2429)', async () => {
        playback.set({
            ...source,
            streamUrl: 'https://fixture.test/live/u/p/1?output_format=mp4',
        });
        answer = MP4;
        expect(controller.tryRecover(failure)).toBe('deferred');
        await render();
        expect(controller.sourceKind()).toBe('native');
    });

    it('restarts a .htm page that serves HLS', async () => {
        playback.set({
            ...source,
            streamUrl: 'https://fixture.test/play.htm?token=synthetic',
        });
        expect(
            controller.tryRecover({
                ...failure,
                source: PlaybackDiagnosticSource.Native,
                code: PlaybackDiagnosticCode.UnknownPlaybackError,
                nativeErrorCode: 4,
            })
        ).toBe('deferred');
        await render();
        expect(controller.sourceKind()).toBe('hls');
    });

    it('does not override when the bytes confirm the first engine', async () => {
        answer = TS;
        expect(controller.tryRecover(failure, report)).toBe('deferred');
        expect(report).not.toHaveBeenCalled();
        await render();
        // The original failure is reported without a second attempt.
        expect(report).toHaveBeenCalledTimes(1);
        expect(controller.pending()).toBe(false);
        expect(controller.sourceKind()).toBeNull();
        expect(controller.playback()).toBe(playback());
        // The second failure reaches the diagnostic.
        expect(controller.tryRecover(failure)).toBe(false);
    });

    it.each([null, {}, { head: encode('<html>') }])(
        'gives up quietly when the response is inconclusive: %p',
        async (value) => {
            answer = value as StreamHead | null;
            expect(controller.tryRecover(failure, report)).toBe('deferred');
            await render();
            expect(report).toHaveBeenCalledTimes(1);
            expect(controller.sourceKind()).toBeNull();
            expect(controller.tryRecover(failure)).toBe(false);
        }
    );

    it('treats a failing read as inconclusive', async () => {
        readHead.mockRejectedValueOnce(new Error('CORS'));
        expect(controller.tryRecover(failure)).toBe('deferred');
        await render();
        expect(controller.pending()).toBe(false);
        expect(controller.sourceKind()).toBeNull();
    });

    it('reports a refused stream as a connection limit and reads again on a retry', async () => {
        answer = REFUSED;
        expect(controller.tryRecover(failure, report)).toBe('deferred');
        await render();
        expect(report).toHaveBeenLastCalledWith({
            ...failure,
            code: PlaybackDiagnosticCode.NetworkError,
            httpStatus: 503,
            connectionLimitReached: true,
        });
        expect(controller.sourceKind()).toBeNull();
        // The engine repeating its error for this attempt reads nothing.
        expect(controller.tryRecover(failure)).toBe(false);
        expect(readHead).toHaveBeenCalledTimes(1);

        // A retry reads again and reports what is true then: a stream is
        // free, and the bytes confirm the first engine.
        intent.update((value) => value + 1);
        answer = TS;
        expect(controller.tryRecover(failure, report)).toBe('deferred');
        await render();
        expect(report).toHaveBeenLastCalledWith();
        // That read counted, so the session's one read is used up.
        intent.update((value) => value + 1);
        expect(controller.tryRecover(failure)).toBe(false);
        expect(readHead).toHaveBeenCalledTimes(2);
    });

    it('does not blame a connection limit for a decode failure', async () => {
        answer = REFUSED;
        const decode = {
            ...failure,
            code: PlaybackDiagnosticCode.MediaDecodeError,
        };
        expect(controller.tryRecover(decode, report)).toBe('deferred');
        await render();
        expect(report).toHaveBeenLastCalledWith();
        intent.update((value) => value + 1);
        expect(controller.tryRecover(decode)).toBe(false);
    });

    it.each([
        ['a refusal', REFUSED],
        ['another engine', HLS],
    ])('ignores %s that arrives after playback started', async (_, late) => {
        let resolve!: (value: StreamHead | null) => void;
        readHead.mockImplementationOnce(
            () => new Promise((done) => (resolve = done))
        );
        expect(controller.tryRecover(failure, report)).toBe('deferred');
        await render();

        controller.started();
        expect(controller.pending()).toBe(false);
        resolve(late);
        await render();

        expect(report).not.toHaveBeenCalled();
        expect(controller.sourceKind()).toBeNull();
        expect(controller.playback()).toBe(playback());
    });

    it('tries only once per session, even after the learned engine fails', async () => {
        expect(controller.tryRecover(failure)).toBe('deferred');
        await render();
        expect(controller.sourceKind()).toBe('hls');
        expect(controller.tryRecover(failure)).toBe(false);
        expect(readHead).toHaveBeenCalledTimes(1);
    });

    it('keeps the learned engine across a user retry', async () => {
        controller.tryRecover(failure);
        await render();
        intent.update((value) => value + 1);
        expect(controller.sourceKind()).toBe('hls');
    });

    it('forgets the learned engine for another channel', async () => {
        controller.tryRecover(failure);
        await render();
        sessionKey.set('playlist-a/channel-2');
        playback.set({ ...source, streamUrl: 'https://fixture.test/live/2' });
        expect(controller.sourceKind()).toBeNull();
        expect(controller.tryRecover(failure)).toBe('deferred');
    });

    it('never touches a stream that already played', () => {
        controller.started();
        expect(controller.tryRecover(failure)).toBe(false);
    });

    it.each([
        PlaybackDiagnosticCode.NetworkError,
        PlaybackDiagnosticCode.BrowserAccessError,
        PlaybackDiagnosticCode.DrmOrEncryption,
        PlaybackDiagnosticCode.UnsupportedCodec,
    ])('leaves %s failures to the diagnostic', (code) => {
        expect(controller.tryRecover({ ...failure, code })).toBe(false);
    });

    it('leaves HTTP error responses to the diagnostic', () => {
        expect(controller.tryRecover({ ...failure, httpStatus: 404 })).toBe(
            false
        );
    });

    it.each([
        ['DRM streams', { drm: { supported: true } }],
        ['single-use links', { requiresFreshStreamUrl: true }],
    ])('skips %s', (_label, extra) => {
        playback.set({ ...source, ...(extra as object) });
        expect(controller.tryRecover(failure)).toBe(false);
    });

    it('skips Embedded MPV, which reads the stream itself', () => {
        player.set(VideoPlayer.EmbeddedMpv);
        expect(controller.tryRecover(failure)).toBe(false);
    });

    it('is off without a reader', () => {
        create(null);
        expect(controller.tryRecover(failure)).toBe(false);
    });

    it('drops a late answer after the channel changed', async () => {
        let resolve!: (value: StreamHead | null) => void;
        readHead.mockImplementationOnce(
            () => new Promise((done) => (resolve = done))
        );
        controller.tryRecover(failure);
        await render();
        expect(readHead).toHaveBeenCalledTimes(1);
        const signalSeen = readHead.mock.calls[0][1];
        sessionKey.set('playlist-a/channel-2');
        playback.set({ ...source, streamUrl: 'https://fixture.test/live/2' });
        resolve(HLS);
        await render();
        expect(controller.sourceKind()).toBeNull();
        expect(signalSeen.aborted).toBe(false);
        controller.destroy();
        expect(signalSeen.aborted).toBe(true);
    });

    it('drops the answer when the user switched player meanwhile', async () => {
        let resolve!: (value: StreamHead | null) => void;
        readHead.mockImplementationOnce(
            () => new Promise((done) => (resolve = done))
        );
        controller.tryRecover(failure);
        await render();
        player.set(VideoPlayer.VideoJs);
        resolve(HLS);
        await render();
        expect(controller.sourceKind()).toBeNull();
        expect(controller.pending()).toBe(false);
    });
});
