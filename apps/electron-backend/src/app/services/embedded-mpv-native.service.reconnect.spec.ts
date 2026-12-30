/**
 * Reconnect and session-option behaviour of EmbeddedMpvNativeService. Kept
 * apart from embedded-mpv-native.service.spec.ts, which is close to the
 * 1200-line spec limit; the mocks mirror that file.
 */
import type {
    EmbeddedMpvBounds,
    EmbeddedMpvSession,
    EmbeddedMpvSessionStatus,
    ResolvedPortalPlayback,
} from '@iptvnator/shared/interfaces';
import {
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    statSync,
    writeFileSync,
} from 'fs';
import { tmpdir } from 'os';
import path from 'path';
import type { EmbeddedMpvNativeService as EmbeddedMpvNativeServiceType } from './embedded-mpv-native.service';

const mockSpawnSync = jest.fn();
const mockIsFrameCopyRuntimeUsable = jest.fn<boolean, []>();
const mockGetFrameCopyRuntimeAvailability = jest.fn();

jest.mock('child_process', () => ({
    spawnSync: mockSpawnSync,
}));

const recordingTrackerMock = {
    onRecordingStarted: jest.fn(),
    onRecordingStopped: jest.fn(),
    onRecordingInterrupted: jest.fn(),
    observeSnapshot: jest.fn(),
};
jest.mock('./embedded-mpv-recording-tracker', () => ({
    embeddedMpvRecordingTracker: recordingTrackerMock,
}));

jest.mock('./embedded-mpv-frame-copy-platform.util', () => {
    const actual = jest.requireActual(
        './embedded-mpv-frame-copy-platform.util'
    );
    return {
        ...actual,
        getFrameCopyRuntimeAvailability: mockGetFrameCopyRuntimeAvailability,
        isFrameCopyRuntimeUsable: mockIsFrameCopyRuntimeUsable,
    };
});

const powerSaveBlockerMock = {
    start: jest.fn<number, [string]>(() => 1),
    stop: jest.fn<void, [number]>(),
    isStarted: jest.fn<boolean, [number]>(() => true),
};
let userDataDir = '';
const appMock = {
    isPackaged: true,
    getAppPath: () => '/mock/app.asar',
    getPath: () => userDataDir,
    commandLine: { getSwitchValue: jest.fn<string, [string]>(() => '') },
};

jest.mock('electron', () => ({
    app: appMock,
    powerSaveBlocker: powerSaveBlockerMock,
    screen: { getDisplayMatching: jest.fn(() => ({ scaleFactor: 1 })) },
}));

const mainWindowSendMock = jest.fn();
const mainWindowMock = {
    isDestroyed: () => false,
    getNativeWindowHandle: () => Buffer.alloc(8),
    getBounds: () => ({ x: 0, y: 0, width: 1280, height: 720 }),
    webContents: {
        send: mainWindowSendMock,
        on: jest.fn(),
        getZoomFactor: () => 1,
    },
};

jest.mock('../app', () => ({
    __esModule: true,
    default: {
        get mainWindow() {
            return mainWindowMock;
        },
    },
}));

interface MockSnapshot {
    status: EmbeddedMpvSessionStatus;
    positionSeconds: number;
    durationSeconds: number | null;
    volume: number;
    streamUrl: string;
    recording?: { active: boolean; targetPath?: string };
    error?: string;
    errorOrigin?: 'playback' | 'engine';
    rejectedOptionKeys?: string[];
}

const BOUNDS: EmbeddedMpvBounds = { x: 0, y: 0, width: 100, height: 100 };
const LIVE: ResolvedPortalPlayback = {
    streamUrl: 'http://host/live.ts',
    title: 'Live channel',
    isLive: true,
};
const VOD: ResolvedPortalPlayback = {
    streamUrl: 'http://host/movie.mkv',
    title: 'Movie',
    isLive: false,
    startTime: 30,
    contentInfo: {
        playlistId: 'playlist-1',
        contentXtreamId: 7,
        contentType: 'vod',
    },
};

describe('EmbeddedMpvNativeService reconnect', () => {
    let EmbeddedMpvNativeService: typeof EmbeddedMpvNativeServiceType;
    let service: EmbeddedMpvNativeServiceType;
    let addon: {
        isSupported: jest.Mock<boolean, []>;
        createSession: jest.Mock<string, unknown[]>;
        loadPlayback: jest.Mock<void, [string, ResolvedPortalPlayback]>;
        getSessionSnapshot: jest.Mock<MockSnapshot | null, [string]>;
        disposeSession: jest.Mock<void, [string]>;
        setBounds: jest.Mock;
        setPaused: jest.Mock;
        seek: jest.Mock;
        setVolume: jest.Mock;
        setAudioTrack: jest.Mock;
        startRecording: jest.Mock;
        stopRecording: jest.Mock;
        setSubtitleTrack: jest.Mock;
        addSubtitle: jest.Mock;
    };
    let status: EmbeddedMpvSessionStatus;
    let positionSeconds: number;
    let durationSeconds: number | null;
    let recordingActive: boolean;
    let errorOrigin: 'playback' | 'engine' | undefined;
    let rejectedOptionKeys: string[] | undefined;
    let originalPlatform: NodeJS.Platform;
    let originalArch: string;
    let originalExperiment: string | undefined;

    beforeEach(async () => {
        jest.resetModules();
        jest.useFakeTimers();
        jest.setSystemTime(new Date('2026-09-03T10:00:00Z'));
        mainWindowSendMock.mockReset();
        mockSpawnSync.mockReset();
        mockSpawnSync.mockReturnValue({ status: 0 });
        mockIsFrameCopyRuntimeUsable.mockReset();
        mockIsFrameCopyRuntimeUsable.mockReturnValue(false);
        mockGetFrameCopyRuntimeAvailability.mockReset();
        mockGetFrameCopyRuntimeAvailability.mockReturnValue({
            usable: false,
            reason: 'helper-probe-failed',
        });
        originalPlatform = process.platform;
        originalArch = process.arch;
        Object.defineProperty(process, 'platform', { value: 'darwin' });
        Object.defineProperty(process, 'arch', { value: 'arm64' });
        originalExperiment =
            process.env.IPTVNATOR_ENABLE_EMBEDDED_MPV_EXPERIMENT;
        process.env.IPTVNATOR_ENABLE_EMBEDDED_MPV_EXPERIMENT = '1';
        userDataDir = mkdtempSync(
            path.join(tmpdir(), 'iptvnator-mpv-options-')
        );

        ({ EmbeddedMpvNativeService } =
            await import('./embedded-mpv-native.service'));
        service = new EmbeddedMpvNativeService();
        status = 'idle';
        positionSeconds = 0;
        durationSeconds = null;
        recordingActive = false;
        errorOrigin = undefined;
        rejectedOptionKeys = undefined;
        recordingTrackerMock.onRecordingStarted.mockReset();
        recordingTrackerMock.onRecordingStopped.mockReset();
        recordingTrackerMock.onRecordingInterrupted.mockReset();
        recordingTrackerMock.observeSnapshot.mockReset();
        addon = {
            isSupported: jest.fn<boolean, []>(() => true),
            createSession: jest.fn<string, unknown[]>(() => 'session-1'),
            loadPlayback: jest.fn(),
            getSessionSnapshot: jest.fn<MockSnapshot | null, [string]>(() => ({
                status,
                positionSeconds,
                durationSeconds,
                volume: 1,
                streamUrl: LIVE.streamUrl,
                recording: { active: recordingActive },
                ...(errorOrigin ? { errorOrigin } : {}),
                ...(rejectedOptionKeys ? { rejectedOptionKeys } : {}),
            })),
            disposeSession: jest.fn(),
            setBounds: jest.fn(),
            setPaused: jest.fn(),
            seek: jest.fn(),
            setVolume: jest.fn(),
            setAudioTrack: jest.fn(),
            startRecording: jest.fn(),
            stopRecording: jest.fn(),
            setSubtitleTrack: jest.fn(),
            addSubtitle: jest.fn(),
        };
        (service as unknown as { addon: typeof addon }).addon = addon;
    });

    afterEach(() => {
        service.shutdown();
        jest.useRealTimers();
        rmSync(userDataDir, { recursive: true, force: true });
        Object.defineProperty(process, 'platform', { value: originalPlatform });
        Object.defineProperty(process, 'arch', { value: originalArch });
        if (originalExperiment === undefined) {
            delete process.env.IPTVNATOR_ENABLE_EMBEDDED_MPV_EXPERIMENT;
        } else {
            process.env.IPTVNATOR_ENABLE_EMBEDDED_MPV_EXPERIMENT =
                originalExperiment;
        }
    });

    /** Lets the 500 ms poll observe the addon status once. */
    const poll = (next: EmbeddedMpvSessionStatus) => {
        status = next;
        jest.advanceTimersByTime(500);
    };

    const lastUpdate = (): EmbeddedMpvSession | undefined =>
        mainWindowSendMock.mock.calls.at(-1)?.[1] as
            EmbeddedMpvSession | undefined;

    const startPlayingLive = (autoReconnect = true) => {
        service.createSession(BOUNDS, 'Title', 0.5, {
            extraOptions: ['network-timeout=10'],
            autoReconnect,
        });
        service.loadPlayback('session-1', LIVE);
        poll('loading');
        poll('playing');
        expect(addon.loadPlayback).toHaveBeenCalledTimes(1);
    };

    it('hands the session options to the addon', () => {
        service.createSession(BOUNDS, 'Title', 0.5, {
            extraOptions: ['network-timeout=10', 'hwdec=no'],
            autoReconnect: true,
        });

        expect(addon.createSession).toHaveBeenCalledWith(
            expect.any(Buffer),
            expect.objectContaining({ width: 100, height: 100 }),
            'Title',
            0.5,
            ['network-timeout=10', 'hwdec=no']
        );
    });

    it('hands Linux native-view its options through a user-only include file', () => {
        Object.defineProperty(process, 'platform', { value: 'linux' });
        Object.defineProperty(process, 'arch', { value: 'x64' });

        service.createSession(BOUNDS, 'Title', 0.5, {
            extraOptions: [
                'network-timeout=10',
                'http-header-fields=X-Key: secret',
            ],
            autoReconnect: true,
        });

        const addonOptions = addon.createSession.mock.calls[0][4] as string[];
        expect(addonOptions).toHaveLength(1);
        expect(addonOptions[0]).toMatch(/^include=.*session-options-.*\.conf$/);
        const file = addonOptions[0].slice('include='.length);
        expect(path.dirname(file)).toBe(
            path.join(userDataDir, 'embedded-mpv', `options-${process.pid}`)
        );
        expect(readFileSync(file, 'utf8')).toBe(
            'network-timeout=10\nhttp-header-fields=X-Key: secret\n'
        );
        expect(statSync(file).mode & 0o777).toBe(0o600);

        service.disposeSession('session-1');
        expect(existsSync(file)).toBe(false);
    });

    it('sweeps only option directories whose owning process is gone', () => {
        Object.defineProperty(process, 'platform', { value: 'linux' });
        Object.defineProperty(process, 'arch', { value: 'x64' });
        const root = path.join(userDataDir, 'embedded-mpv');
        const staleDir = path.join(root, 'options-2147483646');
        const liveDir = path.join(root, `options-${process.ppid}`);
        mkdirSync(staleDir, { recursive: true });
        mkdirSync(liveDir, { recursive: true });
        writeFileSync(path.join(staleDir, 'session-options-old.conf'), 'x=1\n');
        writeFileSync(path.join(liveDir, 'session-options-live.conf'), 'y=1\n');

        service.createSession(BOUNDS, 'Title', 0.5, {
            extraOptions: ['network-timeout=10'],
            autoReconnect: true,
        });

        expect(existsSync(staleDir)).toBe(false);
        expect(
            existsSync(path.join(liveDir, 'session-options-live.conf'))
        ).toBe(true);
        const ownDir = path.join(root, `options-${process.pid}`);
        expect(existsSync(ownDir)).toBe(true);

        service.shutdown();
        expect(existsSync(ownDir)).toBe(false);
    });

    it('restarts a recording that was running when the stream dropped', () => {
        startPlayingLive();
        service.startRecording('session-1', { title: 'Live channel' });
        expect(addon.startRecording).toHaveBeenCalledTimes(1);
        const firstTarget = addon.startRecording.mock.calls[0][1] as string;
        recordingActive = true;
        poll('playing');

        recordingActive = false;
        poll('error');
        expect(lastUpdate()?.reconnect?.attempt).toBe(1);
        expect(
            recordingTrackerMock.onRecordingInterrupted
        ).not.toHaveBeenCalled();

        status = 'loading';
        jest.advanceTimersByTime(2_000);
        expect(
            recordingTrackerMock.onRecordingInterrupted
        ).toHaveBeenCalledWith('session-1');
        poll('playing');
        // The restart is deferred with a 0 ms timer scheduled from inside
        // the poll tick, which the fake clock parks one millisecond out.
        jest.advanceTimersByTime(1);

        expect(addon.startRecording).toHaveBeenCalledTimes(2);
        const secondTarget = addon.startRecording.mock.calls[1][1] as string;
        expect(secondTarget).not.toBe(firstTarget);
        expect(path.dirname(secondTarget)).toBe(path.dirname(firstTarget));
        expect(recordingTrackerMock.onRecordingStarted).toHaveBeenCalledTimes(
            2
        );
    });

    it('sees a recording that became active only in the loss snapshot', () => {
        startPlayingLive();
        // Recording starts asynchronously: the immediate refresh after
        // startRecording() still reports it inactive.
        service.startRecording('session-1', { title: 'Live channel' });
        expect(lastUpdate()?.recording?.active).toBeFalsy();

        // The next poll carries the activated recording and the drop together.
        recordingActive = true;
        poll('error');
        expect(lastUpdate()?.reconnect?.attempt).toBe(1);

        status = 'loading';
        recordingActive = false;
        jest.advanceTimersByTime(2_000);
        expect(
            recordingTrackerMock.onRecordingInterrupted
        ).toHaveBeenCalledWith('session-1');
        poll('playing');
        jest.advanceTimersByTime(1);

        expect(addon.startRecording).toHaveBeenCalledTimes(2);
    });

    it('captures a recording acknowledged one poll after the drop', () => {
        startPlayingLive();
        service.startRecording('session-1', { title: 'Live channel' });

        // First loss poll: the drop arrives before the recording is
        // acknowledged; the next poll still reports the error, now with
        // the recording active.
        poll('error');
        expect(lastUpdate()?.reconnect?.attempt).toBe(1);
        recordingActive = true;
        poll('error');

        status = 'loading';
        recordingActive = false;
        jest.advanceTimersByTime(2_000);
        expect(
            recordingTrackerMock.onRecordingInterrupted
        ).toHaveBeenCalledWith('session-1');
        poll('playing');
        jest.advanceTimersByTime(1);

        expect(addon.startRecording).toHaveBeenCalledTimes(2);
    });

    it('warns once, by key only, when libmpv rejected a session option', () => {
        const warn = jest
            .spyOn(console, 'warn')
            .mockImplementation(() => undefined);
        try {
            rejectedOptionKeys = ['http-header-fields', 'no-such-option'];
            startPlayingLive();
            poll('playing');
            poll('playing');

            const rejectedWarnings = warn.mock.calls.filter((call) =>
                String(call[1]).includes('rejected extra option')
            );
            expect(rejectedWarnings).toHaveLength(1);
            expect(rejectedWarnings[0][1]).toContain(
                'http-header-fields, no-such-option'
            );
            expect(rejectedWarnings[0][1]).toContain('session-1');
        } finally {
            warn.mockRestore();
        }
    });

    it.each([-1, 2])(
        'restores Linux native subtitle choice %i only on automatic reloads',
        (trackId) => {
            Object.defineProperty(process, 'platform', { value: 'linux' });
            Object.defineProperty(process, 'arch', { value: 'x64' });
            const handle = jest
                .spyOn(mainWindowMock, 'getNativeWindowHandle')
                .mockReturnValue(Buffer.from([2, 0, 0, 0]));
            try {
                startPlayingLive();
            } finally {
                handle.mockRestore();
            }
            const reconnect = () => {
                poll('error');
                status = 'loading';
                jest.advanceTimersByTime(2_000);
                poll('playing');
            };
            service.setSubtitleTrack('session-1', trackId);
            reconnect();
            expect(addon.loadPlayback).toHaveBeenLastCalledWith(
                'session-1',
                LIVE,
                trackId
            );

            service.loadPlayback('session-1', LIVE);
            expect(addon.loadPlayback).toHaveBeenLastCalledWith(
                'session-1',
                LIVE
            );
            poll('loading');
            poll('playing');
            reconnect();
            expect(addon.loadPlayback).toHaveBeenCalledTimes(4);
            expect(addon.loadPlayback).toHaveBeenLastCalledWith(
                'session-1',
                LIVE
            );
        }
    );

    describe('external subtitles', () => {
        let subtitleFile: string;

        beforeEach(() => {
            subtitleFile = path.join(userDataDir, 'movie.srt');
            writeFileSync(
                subtitleFile,
                '1\n00:00:01,000 --> 00:00:02,000\nHi\n'
            );
        });

        function dropAndReload(): void {
            poll('error');
            expect(lastUpdate()?.reconnect?.attempt).toBe(1);
            status = 'loading';
            jest.advanceTimersByTime(2_000);
            poll('playing');
            jest.advanceTimersByTime(1);
        }

        it('re-adds the external subtitle file once the automatic reload plays', () => {
            startPlayingLive();
            service.addSubtitle('session-1', subtitleFile);
            poll('playing');

            dropAndReload();

            expect(addon.addSubtitle).toHaveBeenCalledTimes(2);
            expect(addon.addSubtitle).toHaveBeenLastCalledWith(
                'session-1',
                subtitleFile
            );
        });

        it('does not re-select a file the user had switched away from', () => {
            startPlayingLive();
            service.addSubtitle('session-1', subtitleFile);
            service.setSubtitleTrack('session-1', 1);
            poll('playing');

            dropAndReload();

            expect(addon.addSubtitle).toHaveBeenCalledTimes(1);
        });

        it('forgets the file after a user-driven load', () => {
            startPlayingLive();
            service.addSubtitle('session-1', subtitleFile);
            service.loadPlayback('session-1', LIVE);
            poll('playing');

            dropAndReload();

            expect(addon.addSubtitle).toHaveBeenCalledTimes(1);
        });
    });

    it('files the interruption once even when the first reload attempt fails', () => {
        startPlayingLive();
        service.startRecording('session-1', { title: 'Live channel' });
        recordingActive = true;
        poll('playing');

        recordingActive = false;
        poll('error');
        status = 'loading';
        jest.advanceTimersByTime(2_000);
        poll('error');
        jest.advanceTimersByTime(4_000);

        expect(addon.loadPlayback).toHaveBeenCalledTimes(3);
        expect(
            recordingTrackerMock.onRecordingInterrupted
        ).toHaveBeenCalledTimes(1);
    });

    it('leaves a recording alone when the stream recovers before the reload fires', () => {
        startPlayingLive();
        service.startRecording('session-1', { title: 'Live channel' });
        recordingActive = true;
        poll('playing');

        poll('error');
        expect(lastUpdate()?.reconnect?.attempt).toBe(1);
        // ffmpeg's own reconnect brings the stream back within the backoff;
        // mpv never stopped recording.
        poll('playing');
        jest.advanceTimersByTime(60_000);

        expect(addon.loadPlayback).toHaveBeenCalledTimes(1);
        expect(addon.startRecording).toHaveBeenCalledTimes(1);
        expect(
            recordingTrackerMock.onRecordingInterrupted
        ).not.toHaveBeenCalled();
    });

    it('does not restart a recording the user had stopped or replaced', () => {
        startPlayingLive();
        service.startRecording('session-1', { title: 'Live channel' });
        recordingActive = true;
        poll('playing');
        service.stopRecording('session-1');
        recordingActive = false;
        poll('playing');

        poll('error');
        status = 'loading';
        jest.advanceTimersByTime(2_000);
        poll('playing');
        // The restart is deferred with a 0 ms timer scheduled from inside
        // the poll tick, which the fake clock parks one millisecond out.
        jest.advanceTimersByTime(1);

        expect(addon.startRecording).toHaveBeenCalledTimes(1);
    });

    it('sends an empty option list when no options were captured', () => {
        service.createSession(BOUNDS);

        expect(addon.createSession.mock.calls[0][4]).toEqual([]);
    });

    it('reloads a dropped live stream, tells the renderer, and clears once it plays again', () => {
        startPlayingLive();

        poll('error');

        expect(lastUpdate()?.status).toBe('error');
        expect(lastUpdate()?.reconnect).toEqual({
            attempt: 1,
            maxAttempts: 6,
            nextAttemptAt: new Date(Date.now() + 2_000).toISOString(),
        });
        expect(addon.loadPlayback).toHaveBeenCalledTimes(1);

        status = 'loading';
        jest.advanceTimersByTime(2_000);

        expect(addon.loadPlayback).toHaveBeenCalledTimes(2);
        expect(addon.loadPlayback).toHaveBeenLastCalledWith('session-1', LIVE);
        // keep-open leaves mpv paused after EOF; the reload must clear it.
        expect(addon.setPaused).toHaveBeenCalledWith('session-1', false);
        expect(lastUpdate()?.status).toBe('loading');
        expect(lastUpdate()?.reconnect?.attempt).toBe(1);

        poll('playing');

        expect(lastUpdate()?.status).toBe('playing');
        expect(lastUpdate()?.reconnect).toBeUndefined();
    });

    it('reloads a dropped movie from the position it reached', () => {
        service.createSession(BOUNDS, 'Title', 0.5, {
            extraOptions: [],
            autoReconnect: true,
        });
        service.loadPlayback('session-1', VOD);
        poll('loading');
        positionSeconds = 640;
        poll('playing');
        poll('playing');

        poll('error');
        status = 'loading';
        jest.advanceTimersByTime(2_000);

        expect(addon.loadPlayback).toHaveBeenLastCalledWith('session-1', {
            ...VOD,
            startTime: 640,
        });
    });

    it('treats EOF in the middle of an episode as a drop, not as its end (#1902)', () => {
        service.createSession(BOUNDS, 'Title', 0.5, {
            extraOptions: [],
            autoReconnect: true,
        });
        service.loadPlayback('session-1', VOD);
        poll('loading');
        positionSeconds = 1_260;
        durationSeconds = 2_700;
        poll('playing');

        // mpv drained its cache after the server closed the connection.
        poll('ended');
        expect(lastUpdate()?.status).toBe('ended');
        expect(lastUpdate()?.reconnect?.attempt).toBe(1);

        status = 'loading';
        jest.advanceTimersByTime(2_000);
        expect(addon.loadPlayback).toHaveBeenLastCalledWith('session-1', {
            ...VOD,
            startTime: 1_260,
        });

        // The genuine end of the episode stays the end.
        positionSeconds = 2_700;
        poll('playing');
        poll('ended');
        jest.advanceTimersByTime(60_000);
        expect(lastUpdate()?.status).toBe('ended');
        expect(lastUpdate()?.reconnect).toBeUndefined();
        expect(addon.loadPlayback).toHaveBeenCalledTimes(2);
    });

    it('forgets where the reload resumed once the user seeks', () => {
        service.createSession(BOUNDS, 'Title', 0.5, {
            extraOptions: [],
            autoReconnect: true,
        });
        service.loadPlayback('session-1', VOD);
        poll('loading');
        positionSeconds = 1_260;
        durationSeconds = 2_700;
        poll('playing');
        poll('ended');
        status = 'loading';
        jest.advanceTimersByTime(2_000);
        poll('playing');

        // A seek away and back: the next early EOF near the old resume
        // point is a new drop, not the reload ending where it resumed.
        service.seek('session-1', 600);
        service.seekBy('session-1', 662);
        poll('ended');

        expect(lastUpdate()?.reconnect?.attempt).toBe(2);
    });

    it('treats EOF on a live stream as a drop', () => {
        startPlayingLive();

        poll('ended');
        expect(lastUpdate()?.reconnect?.attempt).toBe(1);

        status = 'loading';
        jest.advanceTimersByTime(2_000);
        expect(addon.loadPlayback).toHaveBeenCalledTimes(2);
    });

    it('leaves an error the engine attributes to itself alone', () => {
        startPlayingLive();

        errorOrigin = 'engine';
        poll('error');
        jest.advanceTimersByTime(120_000);

        expect(lastUpdate()?.status).toBe('error');
        expect(lastUpdate()?.reconnect).toBeUndefined();
        expect(addon.loadPlayback).toHaveBeenCalledTimes(1);
    });

    it('stays quiet when the setting is off', () => {
        startPlayingLive(false);

        poll('error');
        jest.advanceTimersByTime(120_000);

        expect(lastUpdate()?.reconnect).toBeUndefined();
        expect(addon.loadPlayback).toHaveBeenCalledTimes(1);
    });

    it('drops the pending reload when the user loads something else', () => {
        startPlayingLive();
        poll('error');

        const next: ResolvedPortalPlayback = {
            ...LIVE,
            streamUrl: 'http://host/other.ts',
        };
        status = 'loading';
        service.loadPlayback('session-1', next);
        jest.advanceTimersByTime(60_000);

        expect(addon.loadPlayback).toHaveBeenCalledTimes(2);
        expect(addon.loadPlayback).toHaveBeenLastCalledWith('session-1', next);
    });

    it('drops the pending reload when the user pauses from the error state', () => {
        startPlayingLive();
        poll('error');
        expect(lastUpdate()?.reconnect?.attempt).toBe(1);

        service.setPaused('session-1', true);
        expect(addon.setPaused).toHaveBeenCalledWith('session-1', true);
        expect(lastUpdate()?.reconnect).toBeUndefined();
        jest.advanceTimersByTime(60_000);

        expect(addon.loadPlayback).toHaveBeenCalledTimes(1);
    });

    it('drops the pending reload when the session is disposed', () => {
        startPlayingLive();
        poll('error');

        service.disposeSession('session-1');
        jest.advanceTimersByTime(60_000);

        expect(addon.loadPlayback).toHaveBeenCalledTimes(1);
    });

    it('ignores a reconnect callback delivered after disposal', () => {
        startPlayingLive();
        poll('error');
        // Let the pending callback run despite the normal timer cancellation.
        const cancel = jest
            .spyOn(global, 'clearTimeout')
            .mockImplementationOnce(() => undefined);
        try {
            service.disposeSession('session-1');
        } finally {
            cancel.mockRestore();
        }
        jest.advanceTimersByTime(2_000);

        expect(addon.loadPlayback).toHaveBeenCalledTimes(1);
        expect(addon.setPaused).not.toHaveBeenCalled();
    });

    it('still counts the attempt when only the unpause fails', () => {
        startPlayingLive();
        poll('error');
        addon.setPaused.mockImplementationOnce(() => {
            throw new Error('socket not ready');
        });
        const warn = jest
            .spyOn(console, 'warn')
            .mockImplementation(() => undefined);

        try {
            status = 'loading';
            jest.advanceTimersByTime(2_000);

            expect(addon.loadPlayback).toHaveBeenCalledTimes(2);
            expect(lastUpdate()?.reconnect?.attempt).toBe(1);
            poll('playing');
            expect(lastUpdate()?.reconnect).toBeUndefined();
        } finally {
            warn.mockRestore();
        }
    });

    it('keeps the main process alive when a reload attempt throws', () => {
        startPlayingLive();
        poll('error');
        addon.loadPlayback.mockImplementationOnce(() => {
            throw new Error('addon exploded');
        });
        const warn = jest
            .spyOn(console, 'warn')
            .mockImplementation(() => undefined);

        try {
            expect(() => jest.advanceTimersByTime(2_000)).not.toThrow();
            expect(lastUpdate()?.reconnect?.attempt).toBe(2);
        } finally {
            warn.mockRestore();
        }
    });

    it('forwards frame visibility to the active frame-copy engine', () => {
        // Production path: frame-copy is selected by the engine opt-in and
        // never stored in the native-addon cache.
        const setFrameVisible = jest.fn();
        const setRenderVisible = jest.fn();
        Object.assign(addon, { setRenderVisible });
        const holder = service as unknown as { frameCopyAdapter?: unknown };
        holder.frameCopyAdapter = { ...addon, setFrameVisible };
        process.env['IPTVNATOR_ENABLE_EMBEDDED_MPV_FRAME_COPY'] = '1';
        mockIsFrameCopyRuntimeUsable.mockReturnValue(true);
        try {
            service.createSession(BOUNDS);
            service.setFrameVisible('session-1', false);
            expect(setFrameVisible).toHaveBeenCalledWith('session-1', false);
            expect(setRenderVisible).not.toHaveBeenCalled();
        } finally {
            delete process.env['IPTVNATOR_ENABLE_EMBEDDED_MPV_FRAME_COPY'];
            holder.frameCopyAdapter = undefined;
        }
    });

    it('pauses native-view rendering while the window is hidden', () => {
        const setRenderVisible = jest.fn();
        Object.assign(addon, { setRenderVisible });
        service.createSession(BOUNDS);

        service.setFrameVisible('session-1', false);
        service.setFrameVisible('session-1', true);

        expect(setRenderVisible.mock.calls).toEqual([
            ['session-1', false],
            ['session-1', true],
        ]);
    });

    it('sends a native session to the native view even when a frame-copy adapter exists', () => {
        const setRenderVisible = jest.fn();
        const setFrameVisible = jest.fn();
        Object.assign(addon, { setRenderVisible });
        const holder = service as unknown as { frameCopyAdapter?: unknown };
        holder.frameCopyAdapter = { setFrameVisible };
        try {
            service.createSession(BOUNDS);
            service.setFrameVisible('session-1', false);
            expect(setRenderVisible).toHaveBeenCalledWith('session-1', false);
            expect(setFrameVisible).not.toHaveBeenCalled();
        } finally {
            holder.frameCopyAdapter = undefined;
        }
    });

    it('ignores visibility reports for unknown sessions and older addons', () => {
        const setRenderVisible = jest.fn();
        Object.assign(addon, { setRenderVisible });

        service.setFrameVisible('gone', false);
        expect(setRenderVisible).not.toHaveBeenCalled();

        delete (addon as { setRenderVisible?: unknown }).setRenderVisible;
        service.createSession(BOUNDS);
        expect(() => service.setFrameVisible('session-1', false)).not.toThrow();
    });
});
