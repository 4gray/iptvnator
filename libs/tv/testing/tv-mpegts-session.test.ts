import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    TvMpegTsSession,
    mpegTsErrorDiagnostic,
} from '@iptvnator/tv/data-access/tv-mpegts-session';
import type mpegts from 'mpegts.js';
import { NativeSourceSession } from '@iptvnator/tv/data-access/native-source-session';

function fixture(supported = true) {
    const calls: string[] = [];
    let error = (_type?: unknown, _detail?: unknown, _info?: unknown) =>
        undefined;
    let options: unknown;
    const engine = {
        on: (
            _event: string,
            fn: (type?: unknown, detail?: unknown, info?: unknown) => undefined
        ) => {
            error = fn;
        },
        attachMediaElement: () => calls.push('attach'),
        load: () => calls.push('load'),
        pause: () => calls.push('pause'),
        unload: () => calls.push('unload'),
        detachMediaElement: () => calls.push('detach'),
        destroy: () => calls.push('destroy'),
    };
    const library = {
        getFeatureList: () => ({ mseLivePlayback: supported }),
        LoggingControl: { enableAll: true },
        Events: { ERROR: 'error' },
        createPlayer: (input: unknown) => {
            options = input;
            calls.push('create');
            return engine;
        },
    } as unknown as typeof mpegts;
    return {
        calls,
        library,
        trigger: (type?: unknown, detail?: unknown, info?: unknown) =>
            error(type, detail, info),
        input: () => options,
    };
}

const video = {} as HTMLVideoElement;
const ts = 'https://fixture.invalid/exact/live.ts';
test('only exact TS URL with capable MSE; no credentials or URL rewrites', async () => {
    const f = fixture();
    const s = new TvMpegTsSession(
        async () => f.library,
        () => true
    );
    let errors = 0;
    assert.equal(
        await s.start(
            video,
            'https://fixture.invalid/live.m3u8',
            () => undefined
        ),
        'native'
    );
    assert.deepEqual(f.calls, []);
    assert.equal(await s.start(video, ts, () => errors++), 'started');
    assert.deepEqual(f.input(), {
        type: 'mpegts',
        isLive: true,
        url: ts,
        cors: true,
        withCredentials: false,
    });
    assert.equal(f.library.LoggingControl.enableAll, false);
    f.trigger();
    assert.equal(errors, 1);
    s.stop();
    f.trigger();
    assert.equal(errors, 1, 'retired engine callbacks ignored');
    assert.deepEqual(f.calls, [
        'create',
        'attach',
        'load',
        'pause',
        'unload',
        'detach',
        'destroy',
    ]);
});

test('unsupported MSE/stream IO falls back native and does not create an engine', async () => {
    const f = fixture(false);
    const s = new TvMpegTsSession(
        async () => f.library,
        () => true
    );
    assert.equal(await s.start(video, ts, () => undefined), 'native');
    assert.deepEqual(f.calls, []);
});

test('pause or source replacement retires delayed library load', async () => {
    const f = fixture();
    let release!: (m: typeof mpegts) => void;
    const pending = new Promise<typeof mpegts>(
        (resolve) => (release = resolve)
    );
    const s = new TvMpegTsSession(
        () => pending,
        () => true
    );
    const result = s.start(video, ts, () => assert.fail('late error'));
    s.cancelPendingAttach();
    release(f.library);
    assert.equal(await result, 'retired');
    assert.deepEqual(f.calls, []);
});

test('a paused attached TS error cannot start a new format until an explicit resume', async () => {
    const fake = fixture();
    const engine = new TvMpegTsSession(
        async () => fake.library,
        () => true
    );
    const globalMediaSource = Object.getOwnPropertyDescriptor(
        globalThis,
        'MediaSource'
    );
    Object.defineProperty(globalThis, 'MediaSource', {
        value: class {},
        configurable: true,
    });
    let alternates = 0;
    const modelVideo = { canPlayType: () => '' } as unknown as HTMLVideoElement;
    const source = new NativeSourceSession(
        modelVideo,
        {
            nativeError: () => assert.fail('unexpected native error'),
            ownsPlayback: () => true,
            retryAlternative: () => {
                alternates++;
                return true;
            },
            failure: () => assert.fail('unexpected TS failure'),
            changed: () => undefined,
        },
        engine
    );
    try {
        assert.equal(await source.load(ts, true), true);
        source.cancelPendingAttach();
        fake.trigger();
        assert.equal(alternates, 0, 'paused source cannot retry');
        source.activate();
        fake.trigger();
        assert.equal(
            alternates,
            1,
            'explicit resume reauthorizes current source'
        );
    } finally {
        if (globalMediaSource)
            Object.defineProperty(globalThis, 'MediaSource', globalMediaSource);
        else Reflect.deleteProperty(globalThis, 'MediaSource');
        engine.stop();
    }
});

test('MPEG-TS error diagnostics expose only allowlisted categories and true HTTP statuses', () => {
    const secret = 'synthetic-credential-marker';
    assert.equal(
        mpegTsErrorDiagnostic('NetworkError', 'HttpStatusCodeInvalid', {
            code: 403,
            msg: secret,
        }),
        'MPEG-TS engine error (NetworkError/HttpStatusCodeInvalid, HTTP 403)'
    );
    assert.equal(
        mpegTsErrorDiagnostic('NetworkError', 'Exception', {
            code: 403,
            msg: secret,
        }),
        'MPEG-TS engine error (NetworkError/Exception)'
    );
    assert.equal(
        mpegTsErrorDiagnostic('MediaError', 'CodecUnsupported', {
            code: 403,
            msg: secret,
        }),
        'MPEG-TS engine error (MediaError/CodecUnsupported)'
    );
    assert.equal(
        mpegTsErrorDiagnostic(secret, secret, { code: 403, msg: secret }),
        'MPEG-TS engine error (Unknown/Unknown)'
    );
    for (const code of [0, 99, '403', 599.5, 600, NaN, Infinity])
        assert.equal(
            mpegTsErrorDiagnostic('NetworkError', 'HttpStatusCodeInvalid', {
                code,
                msg: secret,
            }),
            'MPEG-TS engine error (NetworkError/HttpStatusCodeInvalid)'
        );
});

test('active MPEG-TS engine reports one diagnostic and a retired callback reports none', async () => {
    const f = fixture();
    const logs: string[] = [];
    const s = new TvMpegTsSession(
        async () => f.library,
        () => true,
        (message) => logs.push(message)
    );
    let errors = 0;
    assert.equal(await s.start(video, ts, () => errors++), 'started');
    f.trigger('NetworkError', 'HttpStatusCodeInvalid', {
        code: 401,
        msg: 'do-not-log',
    });
    f.trigger('MediaError', 'CodecUnsupported', { msg: 'do-not-log' });
    s.stop();
    f.trigger('NetworkError', 'Exception', { msg: 'retired' });
    assert.deepEqual(logs, [
        'MPEG-TS engine error (NetworkError/HttpStatusCodeInvalid, HTTP 401)',
    ]);
    assert.equal(errors, 2, 'existing error callback semantics unchanged');
});

test('retired playback ownership suppresses engine errors and diagnostics without destroying paused media', async () => {
    const f = fixture();
    const logs: string[] = [];
    let owner = true;
    let errors = 0;
    const session = new TvMpegTsSession(
        async () => f.library,
        () => true,
        (message) => logs.push(message)
    );
    assert.equal(
        await session.start(
            video,
            ts,
            () => errors++,
            () => owner
        ),
        'started'
    );
    owner = false;
    f.trigger('NetworkError', 'HttpStatusCodeInvalid', { code: 401 });
    assert.deepEqual(logs, []);
    assert.equal(errors, 0);
    owner = true;
    f.trigger('NetworkError', 'HttpStatusCodeInvalid', { code: 403 });
    assert.equal(errors, 1);
    assert.equal(logs.length, 1);
    session.stop();
});
