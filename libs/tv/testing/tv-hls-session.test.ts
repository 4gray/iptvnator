import assert from 'node:assert/strict';
import { test } from 'node:test';
import type Hls from 'hls.js';
import type { HlsConfig } from 'hls.js';
import { JSDOM } from 'jsdom';
import {
    TvHlsSession,
    hlsErrorDiagnostic,
} from '@iptvnator/tv/data-access/tv-hls-session';
import { NativePlayer } from '@iptvnator/tv/data-access';
import type { Media } from '@iptvnator/tv/util';

const hls = 'https://fixture.example.test/live/exact.m3u8?token=synthetic';
const ts = 'https://fixture.example.test/live/exact.ts?token=synthetic';
const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
const manifest = 'manifest';
const fatal = 'error';

function fixture(supported = true) {
    const engines: FakeHls[] = [];
    class FakeHls {
        static Events = { ERROR: fatal, MANIFEST_PARSED: manifest };
        static isSupported() {
            return supported;
        }
        readonly events = new Map<
            string,
            (event: string, data?: unknown) => void
        >();
        readonly calls: string[] = [];
        url?: string;
        video?: HTMLVideoElement;
        constructor(readonly config: Partial<HlsConfig>) {
            engines.push(this);
        }
        on(event: string, handler: (event: string, data?: unknown) => void) {
            this.events.set(event, handler);
        }
        emit(event: string, data?: unknown) {
            this.events.get(event)?.(event, data);
        }
        attachMedia(video: HTMLVideoElement) {
            this.calls.push('attach');
            this.video = video;
        }
        loadSource(url: string) {
            this.calls.push('load');
            this.url = url;
        }
        stopLoad() {
            this.calls.push('stop');
        }
        detachMedia() {
            this.calls.push('detach');
        }
        destroy() {
            this.calls.push('destroy');
        }
    }
    return { engines, library: FakeHls as unknown as typeof Hls };
}

test('exact HLS only, waits for manifest, capped light config and no credential override', async () => {
    const f = fixture();
    const logs: string[] = [];
    const session = new TvHlsSession(
        async () => f.library,
        () => true,
        (message) => logs.push(message)
    );
    const video = {} as HTMLVideoElement;
    assert.equal(await session.start(video, ts, () => assert.fail()), 'native');
    assert.equal(f.engines.length, 0);
    let errors = 0;
    const started = session.start(video, hls, () => errors++);
    await flush();
    const engine = f.engines[0];
    assert.equal(engine.url, hls);
    assert.deepEqual(engine.calls, ['attach', 'load']);
    assert.equal(engine.config.enableWorker, false);
    assert.equal(engine.config.progressive, false);
    assert.equal(engine.config.maxBufferSize, 8_000_000);
    assert.equal(engine.config.emeEnabled, false);
    assert.equal(engine.config.fragLoadPolicy?.default.errorRetry, null);
    const xhr = { withCredentials: true } as XMLHttpRequest;
    engine.config.xhrSetup?.(xhr, hls, {} as never);
    assert.equal(xhr.withCredentials, false);
    engine.emit(manifest);
    assert.equal(await started, 'started');
    engine.emit(fatal, {
        fatal: false,
        type: 'networkError',
        details: 'fragLoadError',
    });
    assert.equal(errors, 0);
    engine.emit(fatal, {
        fatal: true,
        type: 'networkError',
        details: 'fragLoadError',
        response: { code: 404, url: hls },
    });
    engine.emit(fatal, {
        fatal: true,
        type: 'networkError',
        details: 'fragLoadError',
    });
    assert.equal(errors, 1);
    assert.deepEqual(logs, [
        'HLS engine error (networkError/fragLoadError, HTTP 404)',
    ]);
    session.stop();
    engine.emit(fatal, { fatal: true });
    assert.equal(errors, 1);
    assert.deepEqual(engine.calls, [
        'attach',
        'load',
        'stop',
        'detach',
        'destroy',
    ]);
});

test('HLS readiness checks support and current ownership without attaching a decoder', async () => {
    const f = fixture();
    const ready = new TvHlsSession(
        async () => f.library,
        () => true
    );
    assert.equal(await ready.canStart(() => true), true);
    assert.equal(f.engines.length, 0);
    let owner = true;
    const late = ready.canStart(() => owner);
    owner = false;
    assert.equal(await late, false);
    const unsupported = new TvHlsSession(
        async () => fixture(false).library,
        () => true
    );
    assert.equal(await unsupported.canStart(() => true), false);
    const missing = new TvHlsSession(
        async () => {
            throw new Error('No local script');
        },
        () => true
    );
    assert.equal(await missing.canStart(() => true), false);
});

test('unsupported MSE, pending library cancel and pending manifest cancel retire cleanly', async () => {
    const f = fixture(false);
    const s = new TvHlsSession(
        async () => f.library,
        () => true
    );
    assert.equal(
        await s.start({} as HTMLVideoElement, hls, () => assert.fail()),
        'native'
    );
    assert.equal(f.engines.length, 0);
    const valid = fixture();
    let release!: (engine: typeof Hls) => void;
    const pending = new Promise<typeof Hls>((resolve) => (release = resolve));
    const session = new TvHlsSession(
        () => pending,
        () => true
    );
    const first = session.start({} as HTMLVideoElement, hls, () =>
        assert.fail()
    );
    session.cancelPendingAttach();
    release(valid.library);
    assert.equal(await first, 'retired');
    assert.equal(valid.engines.length, 0);
    const second = session.start({} as HTMLVideoElement, hls, () =>
        assert.fail()
    );
    await flush();
    const engine = valid.engines[0];
    session.cancelPendingAttach();
    assert.equal(await second, 'retired');
    engine.emit(manifest);
    engine.emit(fatal, { fatal: true });
    assert.deepEqual(engine.calls, [
        'attach',
        'load',
        'stop',
        'detach',
        'destroy',
    ]);
});

test('fatal manifest before ready fails once without forwarding raw URL or calling post-ready handler', async () => {
    const f = fixture();
    const logs: string[] = [];
    const session = new TvHlsSession(
        async () => f.library,
        () => true,
        (m) => logs.push(m)
    );
    const result = session.start({} as HTMLVideoElement, hls, () =>
        assert.fail()
    );
    await flush();
    f.engines[0].emit(fatal, {
        fatal: true,
        type: 'networkError',
        details: 'manifestLoadError',
        response: { code: 403, text: hls },
        reason: hls,
    });
    assert.equal(await result, 'failed');
    assert.deepEqual(logs, [
        'HLS engine error (networkError/manifestLoadError, HTTP 403)',
    ]);
    assert.equal(
        hlsErrorDiagnostic({
            type: hls,
            details: hls,
            response: { code: 600 },
        }),
        'HLS engine error (Unknown/Unknown)'
    );
    assert.equal(
        hlsErrorDiagnostic({
            type: 'networkError',
            details: 'manifestLoadError',
            response: { code: 0 },
        }),
        'HLS engine error (networkError/manifestLoadError)'
    );
});

test('NativePlayer prefers native HLS, retries the same advertised HLS once, then existing TS; pause cancels an attaching engine', async () => {
    const dom = new JSDOM('<video></video>');
    const previous = {
        document: globalThis.document,
        window: globalThis.window,
        MediaSource: globalThis.MediaSource,
    };
    const f = fixture();
    const scripts: string[] = [];
    Object.assign(dom.window, { Hls: f.library });
    Object.assign(globalThis, {
        document: dom.window.document,
        window: dom.window,
        MediaSource: { isTypeSupported: () => true },
    });
    const oldAppend = dom.window.document.head.appendChild.bind(
        dom.window.document.head
    );
    dom.window.document.head.appendChild = ((node: Node) => {
        const result = oldAppend(node);
        if (node instanceof dom.window.HTMLScriptElement) {
            scripts.push(node.getAttribute('src')!);
            queueMicrotask(() =>
                node.dispatchEvent(new dom.window.Event('load'))
            );
        }
        return result;
    }) as typeof dom.window.document.head.appendChild;
    const video = dom.window.document.querySelector('video')!;
    const current = () =>
        video.getAttribute('src') || video.querySelector('source')?.src || '';
    const plays: string[] = [];
    const failures: string[] = [];
    Object.defineProperties(video, {
        load: { value: () => undefined },
        play: {
            value: async () => {
                plays.push(current());
            },
        },
        pause: { value: () => undefined },
        canPlayType: { value: () => 'probably' },
        paused: { value: false },
        readyState: { value: 4 },
        currentSrc: { get: current },
    });
    const item: Media = {
        id: 'live',
        sourceId: 'source',
        providerId: '1',
        kind: 'live',
        title: 'Synthetic test',
        raw: {},
    };
    const playback = {
        url: hls,
        liveVariants: [
            { format: 'm3u8' as const, url: hls },
            { format: 'ts' as const, url: ts },
        ],
    };
    const player = new NativePlayer(
        video,
        async () => undefined,
        (message) => failures.push(message),
        () => undefined
    );
    try {
        await player.play(item, playback, 0);
        assert.equal(current(), hls);
        assert.deepEqual(scripts, []);
        video
            .querySelector('source')!
            .dispatchEvent(new dom.window.Event('error'));
        await flush();
        assert.deepEqual(scripts, ['./engines/hls.js']);
        assert.equal(f.engines.length, 1);
        assert.equal(f.engines[0].url, hls);
        assert.equal(current(), '');
        f.engines[0].emit(manifest);
        await flush();
        f.engines[0].emit(fatal, {
            fatal: true,
            type: 'networkError',
            details: 'fragLoadError',
        });
        await flush();
        assert.equal(current(), ts);
        assert.equal(f.engines.length, 1);
        assert.equal(failures.length, 0);
        f.engines[0].emit(fatal, { fatal: true });
        assert.equal(current(), ts);
        await player.play(item, playback, 0);
        video
            .querySelector('source')!
            .dispatchEvent(new dom.window.Event('error'));
        await flush();
        assert.equal(f.engines.length, 2);
        const beforePause = plays.length;
        player.pause();
        f.engines[1].emit(manifest);
        f.engines[1].emit(fatal, { fatal: true });
        await flush();
        assert.equal(plays.length, beforePause);
        assert.equal(failures.length, 0);
        assert.ok(f.engines[1].calls.includes('destroy'));
        player.resume();
        player.resume();
        await flush();
        assert.equal(plays.length, beforePause, 'wait for reattachment');
        assert.equal(f.engines.length, 3);
        assert.equal(f.engines[2].url, hls);
        f.engines[2].emit(manifest);
        await flush();
        assert.equal(plays.length, beforePause + 1);
        assert.deepEqual(failures, []);
    } finally {
        player.dispose();
        dom.window.close();
        Object.assign(globalThis, previous);
    }
});

test('retired playback ownership prevents delayed HLS attachment and suppresses paused engine diagnostics', async () => {
    const f = fixture();
    let owner = true;
    const logs: string[] = [];
    let release!: (value: typeof Hls) => void;
    const pending = new Promise<typeof Hls>((resolve) => {
        release = resolve;
    });
    const session = new TvHlsSession(
        () => pending,
        () => true,
        (m) => logs.push(m)
    );
    const video = {} as HTMLVideoElement;
    const first = session.start(
        video,
        hls,
        () => assert.fail('retired callback'),
        () => owner
    );
    owner = false;
    release(f.library);
    assert.equal(await first, 'retired');
    assert.equal(f.engines.length, 0);
    owner = true;
    const second = session.start(
        video,
        hls,
        () => assert.fail('paused callback'),
        () => owner
    );
    await flush();
    const engine = f.engines[0];
    engine.emit(manifest);
    assert.equal(await second, 'started');
    owner = false;
    engine.emit(fatal, {
        fatal: true,
        type: 'networkError',
        details: 'fragLoadError',
    });
    assert.deepEqual(logs, []);
    session.stop();
    engine.emit(fatal, { fatal: true });
    assert.deepEqual(logs, []);
});
