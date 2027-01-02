import path from 'path';

// The adapter reaches `electron` through the platform util for packaged
// paths only; mocking it keeps this suite independent of the Electron binary
// being present (a CI runner can restore node_modules without it).
jest.mock('electron', () => ({
    app: {
        isPackaged: false,
        getAppPath: () => '/mock/app',
        getPath: () => '/mock/user-data',
    },
}));

const spawnMock = jest.fn();
jest.mock('child_process', () => ({
    spawn: (...args: unknown[]) => spawnMock(...args),
}));

import type { EmbeddedMpvFrameCopyAdapter } from './embedded-mpv-frame-copy.adapter';
import {
    frameCopyHwdecArgs,
    frameCopyWideGamutArgs,
} from './embedded-mpv-frame-copy-spawn';
import { EmbeddedMpvSessionGoneError } from './embedded-mpv-session-errors';
import {
    createFrameCopyAdapter,
    createFrameCopySession,
    FakeHelperProcess,
    type FrameSourceChange,
} from './embedded-mpv-frame-copy.adapter.test-helpers';

// The Linux loader-environment contract lives in
// embedded-mpv-frame-copy.adapter.linux-env.spec.ts.
describe('EmbeddedMpvFrameCopyAdapter', () => {
    let child: FakeHelperProcess;
    let frameSourceChanges: FrameSourceChange[];
    let adapter: EmbeddedMpvFrameCopyAdapter;

    beforeEach(() => {
        jest.useFakeTimers();
        child = new FakeHelperProcess();
        spawnMock.mockReset();
        spawnMock.mockReturnValue(child);
        ({ adapter, frameSourceChanges } = createFrameCopyAdapter());
    });

    afterEach(() => {
        jest.useRealTimers();
    });

    const createSession = () => createFrameCopySession(adapter);

    describe('HLS timestamp resets', () => {
        const platform = process.platform;
        const option = 'gapless-audio';

        afterEach(() => {
            Object.defineProperty(process, 'platform', { value: platform });
        });

        it('scopes continuous audio output to each Linux live HLS load', () => {
            Object.defineProperty(process, 'platform', { value: 'linux' });
            const id = createSession();
            const live = {
                streamUrl: 'https://example.test/stream.m3u8',
                title: 'Synthetic channel',
                isLive: true,
            };
            const load = (input: typeof live) => {
                adapter.loadPlayback(id, input);
                return child.stdin.written.at(-1);
            };
            expect(child.stdin.written[0]).not.toContain(option);
            const command = load(live);
            expect(command).toContain(`opt.${option}=yes`);
            expect(command).toContain('opt.audio-buffer=0.5');
            expect(command).not.toContain('linearize-timestamps');
            expect(load({ ...live, isLive: false })).not.toContain(option);
            expect(
                load({ ...live, streamUrl: 'https://example.test/live.ts' })
            ).not.toContain(option);
            expect(
                load({ ...live, streamUrl: 'https://example.test/live' })
            ).not.toContain(option);
            expect(
                load({ ...live, streamUrl: 'https://example.test/live.m3u' })
            ).toContain(`opt.${option}=yes`);
            expect(
                load({
                    ...live,
                    streamUrl: 'https://example.test/live?extension=m3u8',
                })
            ).toContain(`opt.${option}=yes`);
        });

        it.each([
            ['linux', 'gapless-audio=no'],
            ['linux', 'gapless-audio=weak'],
            ['linux', 'gapless-audio=yes'],
            ['linux', 'audio-spdif=ac3'],
            ['darwin', ''],
            ['win32', ''],
        ])('leaves %s with "%s" untouched', (os, value) => {
            Object.defineProperty(process, 'platform', { value: os });
            const command = loadWithOptions(value ? [value] : []);
            expect(command).not.toContain('opt.gapless-audio=');
            expect(command).not.toContain('opt.audio-buffer=');
        });

        it('rejects a late HLS load after the session was disposed', () => {
            const id = createSession();
            adapter.disposeSession(id);

            expect(() =>
                adapter.loadPlayback(id, {
                    streamUrl: 'https://example.test/live.m3u8',
                    title: 'Synthetic channel',
                    isLive: true,
                })
            ).toThrow('was not found');
            expect(child.stdin.written.at(-1)).toBe('quit\n');
        });

        it('keeps a custom buffer when enabling gapless audio', () => {
            Object.defineProperty(process, 'platform', { value: 'linux' });
            const command = loadWithOptions(['audio-buffer=0.25']);
            expect(command).toContain('opt.gapless-audio=yes');
            expect(command).not.toContain('opt.audio-buffer=');
        });

        function loadWithOptions(options: string[]) {
            const id = adapter.createSession(
                Buffer.alloc(0),
                { x: 0, y: 0, width: 640, height: 360 },
                'Synthetic channel',
                0.8,
                options
            );
            adapter.loadPlayback(id, {
                streamUrl: 'https://example.test/live.m3u8',
                title: 'Synthetic channel',
                isLive: true,
            });
            return child.stdin.written.at(-1);
        }
    });

    it.each(['original', 'crop', 'stretch'])(
        'forwards %s fit to its helper session',
        (mode) => {
            const id = createSession();
            adapter.setVideoFit(id, mode);
            expect(child.stdin.written.at(-1)).toBe(
                `video-fit\tvalue=${mode}\n`
            );
        }
    );

    it('spawns the helper with device-pixel size and initial volume', () => {
        const sessionId = createSession();
        expect(sessionId).toMatch(/^impv-fc-/);
        const [helperPath, args] = spawnMock.mock.calls[0];
        expect(helperPath).toBe('/native/helper');
        expect(args).toEqual([
            '--shm-base',
            `/${sessionId}`,
            '--width',
            '1280',
            '--height',
            '720',
            '--volume',
            '0.8',
            '--mpv-options-stdin',
            // Host dependent: macOS adds the wide-gamut switch.
            ...frameCopyWideGamutArgs(process.platform),
        ]);
        expect(child.stdin.written[0]).toBe('mpv-options\n');
    });

    it.each([
        [true, undefined, true],
        [false, undefined, false],
        [undefined, undefined, false],
        [false, '1', true],
        [true, '0', false],
    ] as const)(
        'video-size rendering: setting %s with env override %s -> flag %s',
        (setting, override, expected) => {
            if (override === undefined) {
                delete process.env.IPTVNATOR_EMBEDDED_MPV_FRAME_COPY_VIDEO_SIZE;
            } else {
                process.env.IPTVNATOR_EMBEDDED_MPV_FRAME_COPY_VIDEO_SIZE =
                    override;
            }
            try {
                adapter.createSession(
                    Buffer.alloc(0),
                    { x: 0, y: 0, width: 640, height: 360 },
                    'Title',
                    0.8,
                    [],
                    setting
                );
            } finally {
                delete process.env.IPTVNATOR_EMBEDDED_MPV_FRAME_COPY_VIDEO_SIZE;
            }
            expect(
                spawnMock.mock.calls[0][1].includes('--render-at-video-size')
            ).toBe(expected);
        }
    );

    it.each([
        [undefined, false],
        ['1', true],
        ['0', false],
    ] as const)('deferred publish env %s -> flag %s', (value, expected) => {
        const key = 'IPTVNATOR_EMBEDDED_MPV_FRAME_COPY_DEFERRED_PUBLISH';
        if (value === undefined) {
            delete process.env[key];
        } else {
            process.env[key] = value;
        }
        try {
            createSession();
        } finally {
            delete process.env[key];
        }
        expect(spawnMock.mock.calls[0][1].includes('--deferred-publish')).toBe(
            expected
        );
    });

    it.each([
        ['darwin', '1', ['--hwdec', 'videotoolbox-copy']],
        ['darwin', undefined, []],
        ['darwin', '0', []],
        ['linux', '1', []],
        ['win32', '1', []],
    ] as const)(
        'zero-copy kill switch on %s with env %s -> %j',
        (platform, value, expected) => {
            expect(
                frameCopyHwdecArgs(platform, {
                    IPTVNATOR_DISABLE_EMBEDDED_MPV_ZERO_COPY_DECODING: value,
                })
            ).toEqual(expected);
        }
    );

    it('waits for native completion before confirming a volume change', async () => {
        const id = createSession();
        const finished = jest.fn();
        const pending = adapter.setVolume(id, 0.4).then(finished);
        await Promise.resolve();
        expect(finished).not.toHaveBeenCalled();
        child.emitStdout({
            event: 'command-result',
            requestId: '1',
            success: true,
        });
        await pending;
        expect(adapter.getSessionSnapshot(id)?.volume).toBe(0.4);
    });

    it('confirms helper exit before rejecting an ambiguous volume timeout', async () => {
        const id = createSession();
        child.kill.mockImplementation(() => true);
        const failed = jest.fn();
        const pending = adapter.setVolume(id, 0.7).catch(failed);
        await jest.advanceTimersByTimeAsync(3000);
        expect(child.kill).toHaveBeenCalledWith('SIGTERM');
        expect(failed).not.toHaveBeenCalled();
        await jest.advanceTimersByTimeAsync(500);
        expect(child.kill).toHaveBeenCalledWith('SIGKILL');
        expect(failed).not.toHaveBeenCalled();
        child.exitCode = 0;
        child.emit('exit', 0, 'SIGKILL');
        await pending;
        expect(failed).toHaveBeenCalledTimes(1);
    });

    it('caches helper snapshot events for getSessionSnapshot', () => {
        const sessionId = createSession();
        child.emitStdout({
            event: 'snapshot',
            status: 'playing',
            positionSeconds: 12.5,
            durationSeconds: 60,
            volume: 0.8,
            streamUrl: 'http://stream',
            audioTracks: [],
            selectedAudioTrackId: null,
            subtitleTracks: [],
            selectedSubtitleTrackId: null,
            playbackSpeed: 1,
            aspectOverride: 'no',
            recording: { active: false },
        });
        const snapshot = adapter.getSessionSnapshot(sessionId);
        expect(snapshot?.status).toBe('playing');
        expect(snapshot?.positionSeconds).toBe(12.5);
        expect(snapshot?.streamUrl).toBe('http://stream');
    });

    it('carries the helper stats object into the cached snapshot', () => {
        const sessionId = createSession();
        child.emitStdout({
            event: 'snapshot',
            status: 'playing',
            positionSeconds: 1,
            durationSeconds: null,
            volume: 1,
            streamUrl: 'http://stream',
            stats: {
                fps: 25,
                videoBitrateBps: 3_500_000,
                videoCodec: 'h264',
                container: 'mpegts',
                bufferedAheadSeconds: 4.5,
                droppedFrames: 1,
            },
        });

        expect(adapter.getSessionSnapshot(sessionId)?.stats).toEqual({
            fps: 25,
            videoBitrateBps: 3_500_000,
            videoCodec: 'h264',
            container: 'mpegts',
            bufferedAheadSeconds: 4.5,
            droppedFrames: 1,
        });
    });

    it('replaces stats wholesale so a new stream drops the previous numbers', () => {
        const sessionId = createSession();
        child.emitStdout({
            event: 'snapshot',
            status: 'playing',
            positionSeconds: 1,
            streamUrl: 'http://stream-one',
            stats: { videoCodec: 'h264', fps: 25 },
        });
        // The helper emits `stats` on every snapshot, empty included: the
        // adapter merges field by field, so an omitted key would keep the
        // previous channel's codec on screen after a switch.
        child.emitStdout({
            event: 'snapshot',
            status: 'loading',
            positionSeconds: 0,
            streamUrl: 'http://stream-two',
            stats: {},
        });

        expect(adapter.getSessionSnapshot(sessionId)?.stats).toEqual({});
    });

    it('publishes shm generations through onFrameSourceChanged', () => {
        const sessionId = createSession();
        child.emitStdout({
            event: 'shm',
            name: `/${sessionId}-g1`,
            width: 1280,
            height: 720,
            generation: 1,
        });
        expect(frameSourceChanges).toEqual([
            { sessionId, shmName: `/${sessionId}-g1` },
        ]);
        // path.join output is host-specific; build the expectation the
        // same way so the spec passes on Windows checkouts too.
        expect(adapter.getFrameSource(sessionId)?.readerPath).toBe(
            path.join('/native', 'embedded_mpv_frame_reader.node')
        );
    });

    it('sends the session options as the first stdin line, never on argv', () => {
        adapter.createSession(
            Buffer.alloc(0),
            { x: 0, y: 0, width: 640, height: 360 },
            'Title',
            0.8,
            ['network-timeout=10', 'http-header-fields=X-Key: s%cr\tet']
        );
        const [, args] = spawnMock.mock.calls[0];
        expect(args).toContain('--mpv-options-stdin');
        expect(args.join(' ')).not.toContain('network-timeout');
        expect(args.join(' ')).not.toContain('X-Key');
        expect(child.stdin.written[0]).toBe(
            'mpv-options\to000=network-timeout=10\to001=http-header-fields=X-Key: s%25cr%09et\n'
        );
    });

    it('flips the cached snapshot to loading as soon as a load is sent', () => {
        const sessionId = createSession();
        child.emitStdout({
            event: 'snapshot',
            status: 'error',
            error: 'connection reset',
            positionSeconds: 0,
            durationSeconds: null,
            volume: 0.8,
            streamUrl: 'http://stream',
            audioTracks: [],
            selectedAudioTrackId: null,
            subtitleTracks: [],
            selectedSubtitleTrackId: null,
            playbackSpeed: 1,
            aspectOverride: 'no',
            recording: { active: false },
        });
        expect(adapter.getSessionSnapshot(sessionId)?.status).toBe('error');

        adapter.loadPlayback(sessionId, {
            streamUrl: 'http://stream',
            title: 'Live',
        });

        const snapshot = adapter.getSessionSnapshot(sessionId);
        expect(snapshot?.status).toBe('loading');
        expect(snapshot?.error).toBeUndefined();
        expect(snapshot?.streamUrl).toBe('http://stream');
    });

    it('refuses a load once the helper process has exited', () => {
        const sessionId = createSession();
        child.exitCode = 1;
        child.emit('exit', 1, null);
        expect(adapter.getSessionSnapshot(sessionId)?.status).toBe('error');

        expect(() =>
            adapter.loadPlayback(sessionId, {
                streamUrl: 'http://stream',
                title: 'Live',
            })
        ).toThrow(EmbeddedMpvSessionGoneError);
        expect(adapter.getSessionSnapshot(sessionId)?.status).toBe('error');
        expect(
            child.stdin.written.some((line) => line.startsWith('load\t'))
        ).toBe(false);
    });

    it('refuses a load once the helper died from a signal', () => {
        const sessionId = createSession();
        child.signalCode = 'SIGKILL';
        child.emit('exit', null, 'SIGKILL');
        expect(adapter.getSessionSnapshot(sessionId)?.status).toBe('error');

        expect(() =>
            adapter.loadPlayback(sessionId, {
                streamUrl: 'http://stream',
                title: 'Live',
            })
        ).toThrow(EmbeddedMpvSessionGoneError);
        expect(adapter.getSessionSnapshot(sessionId)?.status).toBe('error');
    });

    it('surfaces the helper warning for a session option libmpv rejected', () => {
        const sessionId = createSession();
        const warn = jest
            .spyOn(console, 'warn')
            .mockImplementation(() => undefined);
        try {
            child.emitStdout({
                event: 'log',
                level: 'warn',
                prefix: 'iptvnator',
                text: 'rejected session option nonexistent-option: option not found',
            });
            child.emitStdout({
                event: 'log',
                level: 'warn',
                prefix: 'ffmpeg/demuxer',
                text: 'mpegts: PES packet size mismatch',
            });

            expect(warn).toHaveBeenCalledTimes(1);
            expect(warn.mock.calls[0][1]).toContain(sessionId);
            expect(warn.mock.calls[0][1]).toContain(
                'rejected session option nonexistent-option'
            );
        } finally {
            warn.mockRestore();
        }
    });

    it('encodes loadfile options with percent-escaping', () => {
        const sessionId = createSession();
        adapter.loadPlayback(sessionId, {
            streamUrl: 'http://host/live.m3u8',
            title: 'Tab\there',
            userAgent: 'UA 1.0',
            startTime: 42,
            headers: { 'X-Token': 'abc' },
        });
        const line = child.stdin.written.at(-1) ?? '';
        expect(line.startsWith('load\turl=http://host/live.m3u8\t')).toBe(true);
        expect(line).toContain('opt.force-media-title=Tab%09here');
        expect(line).toContain('opt.user-agent=UA 1.0');
        expect(line).toContain('opt.start=42');
        expect(line).toContain('opt.http-header-fields=X-Token: abc');
    });

    it('sends absolute and relative seeks as distinct protocol commands', () => {
        const sessionId = createSession();

        adapter.seek(sessionId, 42.5);
        expect(child.stdin.written.at(-1)).toBe('seek\tseconds=42.5\n');

        // Arrow/button steps are relative so mpv resolves and merges them
        // itself; an absolute target from the stale snapshot would collapse
        // rapid presses onto one position.
        adapter.seekBy(sessionId, -5);
        expect(child.stdin.written.at(-1)).toBe('seek-by\tseconds=-5\n');
    });

    it('tells the helper to stop and resume producing frames', () => {
        const sessionId = createSession();

        adapter.setFrameVisible(sessionId, false);
        expect(child.stdin.written.at(-1)).toBe('render\tvalue=0\n');

        adapter.setFrameVisible(sessionId, true);
        expect(child.stdin.written.at(-1)).toBe('render\tvalue=1\n');

        expect(() => adapter.setFrameVisible('ended', false)).not.toThrow();
    });

    it('sends the subtitle protocol commands over stdin', () => {
        const sessionId = createSession();

        adapter.addSubtitle(sessionId, '/subs/movie subs.srt');
        expect(child.stdin.written.at(-1)).toBe(
            'sub-add\tpath=/subs/movie subs.srt\n'
        );

        adapter.setSubtitleDelay(sessionId, 1.5);
        expect(child.stdin.written.at(-1)).toBe('sub-delay\tvalue=1.5\n');

        adapter.setSubtitleStyle(sessionId, {
            sizePercent: 150,
            color: '#ffe94f',
            raisePercent: 20,
        });
        expect(child.stdin.written.slice(-3)).toEqual([
            'sub-scale\tvalue=1.5\n',
            'sub-pos\tvalue=80\n',
            'sub-color\tvalue=#ffe94f\n',
        ]);

        // Defaults are sent too, so a previous pick cannot linger.
        adapter.setSubtitleStyle(sessionId, { sizePercent: 100, color: null });
        expect(child.stdin.written.slice(-3)).toEqual([
            'sub-scale\tvalue=1\n',
            'sub-pos\tvalue=100\n',
            'sub-color\tvalue=#FFFFFF\n',
        ]);
    });

    it('sends all picture values in one video-eq command', () => {
        const sessionId = createSession();

        adapter.setPictureAdjustments(sessionId, {
            brightness: 12,
            contrast: -8,
            saturation: 0,
            gamma: 4,
            hue: 0,
        });
        expect(child.stdin.written.at(-1)).toBe(
            'video-eq\tbrightness=12\tcontrast=-8\tsaturation=0\tgamma=4\thue=0\n'
        );
    });

    it('percent-escapes protocol-reserved characters in subtitle paths', () => {
        const sessionId = createSession();
        adapter.addSubtitle(sessionId, '/subs/tab\tname.srt');
        expect(child.stdin.written.at(-1)).toBe(
            'sub-add\tpath=/subs/tab%09name.srt\n'
        );
    });

    it('scales bounds and ignores hidden/degenerate bounds', () => {
        const sessionId = createSession();
        adapter.setBounds(sessionId, { x: 0, y: 0, width: 800, height: 450 });
        expect(child.stdin.written.at(-1)).toBe(
            'size\twidth=1600\theight=900\n'
        );
        const writesBefore = child.stdin.written.length;
        adapter.setBounds(sessionId, {
            x: -10000,
            y: -10000,
            width: 1,
            height: 1,
        });
        expect(child.stdin.written.length).toBe(writesBefore);
    });

    it('maps an unexpected helper exit to a session error', () => {
        const sessionId = createSession();
        child.exitCode = 1;
        child.emit('exit', 1, null);
        const snapshot = adapter.getSessionSnapshot(sessionId);
        expect(snapshot?.status).toBe('error');
        expect(snapshot?.error).toContain('exited unexpectedly');
    });

    it('disposes with quit and escalates to SIGTERM', () => {
        const sessionId = createSession();
        adapter.disposeSession(sessionId);
        expect(child.stdin.written.at(-1)).toBe('quit\n');
        expect(adapter.getSessionSnapshot(sessionId)).toBeNull();
        child.exitCode = null; // helper ignored quit
        jest.advanceTimersByTime(600);
        expect(child.kill).toHaveBeenCalledWith('SIGTERM');
    });

    it('reports unsupported without a helper binary', () => {
        const { adapter: withoutHelper } = createFrameCopyAdapter(null);
        expect(withoutHelper.isSupported()).toBe(false);
    });

    describe('isSupported platform gate', () => {
        const originalPlatform = process.platform;
        const originalArch = process.arch;
        const envName = 'IPTVNATOR_ENABLE_EMBEDDED_MPV_FRAME_COPY';
        const originalEnv = process.env[envName];

        // Set, it opens the gate on Intel Macs.
        beforeEach(() => {
            delete process.env[envName];
        });

        afterAll(() => {
            if (originalEnv !== undefined) {
                process.env[envName] = originalEnv;
            }
        });

        afterEach(() => {
            Object.defineProperty(process, 'platform', {
                value: originalPlatform,
            });
            Object.defineProperty(process, 'arch', { value: originalArch });
        });

        it.each<[NodeJS.Platform, string, boolean]>([
            ['darwin', 'arm64', true],
            ['darwin', 'x64', false],
            ['linux', 'x64', true],
            ['linux', 'arm64', false],
            ['win32', 'x64', true],
            ['freebsd', 'x64', false],
        ])(
            'on %s/%s with a helper binary present -> %s',
            (platform, arch, expected) => {
                Object.defineProperty(process, 'platform', {
                    value: platform,
                });
                Object.defineProperty(process, 'arch', { value: arch });
                expect(adapter.isSupported()).toBe(expected);
            }
        );
    });
});
