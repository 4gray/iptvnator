import type {
    EmbeddedMpvBounds,
    EmbeddedMpvSessionStatus,
    ResolvedPortalPlayback,
} from '@iptvnator/shared/interfaces';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import path from 'path';
import type { EmbeddedMpvNativeService as EmbeddedMpvNativeServiceType } from './embedded-mpv-native.service';

const mockSpawnSync = jest.fn();
const mockIsFrameCopyRuntimeUsable = jest.fn<boolean, []>();
const mockGetFrameCopyRuntimeAvailability = jest.fn();

jest.mock('child_process', () => ({
    spawnSync: mockSpawnSync,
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
    start: jest.fn<number, [string]>(),
    stop: jest.fn<void, [number]>(),
    isStarted: jest.fn<boolean, [number]>(),
};
const commandLineMock = {
    getSwitchValue: jest.fn<string, [string]>(),
};
const appMock = {
    isPackaged: true,
    getAppPath: () => '/mock/app.asar',
    commandLine: commandLineMock,
};

const screenGetDisplayMatchingMock = jest.fn();

jest.mock('electron', () => ({
    app: appMock,
    powerSaveBlocker: powerSaveBlockerMock,
    screen: { getDisplayMatching: screenGetDisplayMatchingMock },
}));

const mainWindowSendMock = jest.fn();
const mainWindowWebContentsOnMock = jest.fn();
const mainWindowGetZoomFactorMock = jest.fn<number, []>();
const mainWindowGetNativeWindowHandleMock = jest.fn<Buffer, []>(() =>
    Buffer.alloc(8)
);
const mainWindowMock = {
    isDestroyed: () => false,
    getNativeWindowHandle: mainWindowGetNativeWindowHandleMock,
    getBounds: () => ({ x: 0, y: 0, width: 1280, height: 720 }),
    webContents: {
        send: mainWindowSendMock,
        on: mainWindowWebContentsOnMock,
        getZoomFactor: mainWindowGetZoomFactorMock,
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
    audioTracks?: never[];
    selectedAudioTrackId?: number | null;
    chapters?: Array<{ timeSeconds: number; title?: string }>;
    stats?: {
        fps?: number;
        videoBitrateBps?: number;
        videoCodec?: string;
        droppedFrames?: number;
    };
    recording?: {
        active: boolean;
        targetPath?: string;
        startedAt?: string;
        error?: string;
    };
    error?: string;
}

interface MockAddon {
    setVideoFit?: jest.Mock<void, [string, string]>;
    isSupported: jest.Mock<boolean, []>;
    createSession: jest.Mock<
        string,
        [Buffer, EmbeddedMpvBounds, string?, number?]
    >;
    loadPlayback: jest.Mock<void, [string, ResolvedPortalPlayback]>;
    setBounds: jest.Mock<void, [string, EmbeddedMpvBounds]>;
    setPaused: jest.Mock<void, [string, boolean]>;
    seek: jest.Mock<void, [string, number]>;
    seekBy?: jest.Mock<void, [string, number]>;
    setVolume: jest.Mock<void, [string, number]>;
    setAudioTrack: jest.Mock<void, [string, number]>;
    startRecording: jest.Mock<void, [string, string]>;
    stopRecording: jest.Mock<void, [string]>;
    getSessionSnapshot: jest.Mock<MockSnapshot | null, [string]>;
    disposeSession: jest.Mock<void, [string]>;
}

function createMockAddon(): MockAddon {
    return {
        isSupported: jest.fn().mockReturnValue(true),
        createSession: jest.fn(),
        loadPlayback: jest.fn(),
        setBounds: jest.fn(),
        setPaused: jest.fn(),
        seek: jest.fn(),
        seekBy: jest.fn(),
        setVolume: jest.fn(),
        setAudioTrack: jest.fn(),
        startRecording: jest.fn(),
        stopRecording: jest.fn(),
        getSessionSnapshot: jest.fn(),
        disposeSession: jest.fn(),
    };
}

const BOUNDS: EmbeddedMpvBounds = { x: 0, y: 0, width: 100, height: 100 };

describe('EmbeddedMpvNativeService power blocker', () => {
    let EmbeddedMpvNativeService: typeof EmbeddedMpvNativeServiceType;
    let service: EmbeddedMpvNativeServiceType;
    let addon: MockAddon;
    let nextBlockerId: number;
    let originalPlatform: NodeJS.Platform;
    let originalArch: string;
    let originalDisplay: string | undefined;
    let originalExperiment: string | undefined;
    let originalOzonePlatformHint: string | undefined;
    let originalWaylandDisplay: string | undefined;
    let tempDirs: string[];

    beforeEach(async () => {
        jest.resetModules();
        powerSaveBlockerMock.start.mockReset();
        powerSaveBlockerMock.stop.mockReset();
        powerSaveBlockerMock.isStarted.mockReset();
        commandLineMock.getSwitchValue.mockReset();
        commandLineMock.getSwitchValue.mockReturnValue('');
        mockSpawnSync.mockReset();
        mockSpawnSync.mockReturnValue({
            status: 0,
        });
        mockIsFrameCopyRuntimeUsable.mockReset();
        mockIsFrameCopyRuntimeUsable.mockReturnValue(false);
        mockGetFrameCopyRuntimeAvailability.mockReset();
        mockGetFrameCopyRuntimeAvailability.mockReturnValue({
            usable: false,
            reason: 'helper-probe-failed',
        });
        mainWindowGetNativeWindowHandleMock.mockReset();
        mainWindowGetNativeWindowHandleMock.mockReturnValue(Buffer.alloc(8));
        mainWindowSendMock.mockReset();
        mainWindowWebContentsOnMock.mockReset();
        mainWindowGetZoomFactorMock.mockReset();
        mainWindowGetZoomFactorMock.mockReturnValue(1);
        screenGetDisplayMatchingMock.mockReset();
        screenGetDisplayMatchingMock.mockReturnValue({ scaleFactor: 1 });
        appMock.isPackaged = true;

        tempDirs = [];
        nextBlockerId = 1;
        powerSaveBlockerMock.start.mockImplementation(() => nextBlockerId++);
        powerSaveBlockerMock.isStarted.mockReturnValue(true);
        originalPlatform = process.platform;
        originalArch = process.arch;
        Object.defineProperty(process, 'platform', {
            value: 'darwin',
        });
        Object.defineProperty(process, 'arch', { value: 'arm64' });
        originalDisplay = process.env.DISPLAY;
        originalExperiment =
            process.env.IPTVNATOR_ENABLE_EMBEDDED_MPV_EXPERIMENT;
        originalOzonePlatformHint = process.env.ELECTRON_OZONE_PLATFORM_HINT;
        originalWaylandDisplay = process.env.WAYLAND_DISPLAY;

        ({ EmbeddedMpvNativeService } =
            await import('./embedded-mpv-native.service'));
        service = new EmbeddedMpvNativeService();
        addon = createMockAddon();
        // The addon is normally loaded via createRequire from a vendored .node
        // file. For unit tests we inject a mock implementation directly.
        (service as unknown as { addon: MockAddon }).addon = addon;
    });

    afterEach(() => {
        service.shutdown();
        jest.useRealTimers();
        for (const tempDir of tempDirs) {
            rmSync(tempDir, { recursive: true, force: true });
        }
        Object.defineProperty(process, 'platform', {
            value: originalPlatform,
        });
        Object.defineProperty(process, 'arch', { value: originalArch });
        restoreEnv('DISPLAY', originalDisplay);
        restoreEnv(
            'IPTVNATOR_ENABLE_EMBEDDED_MPV_EXPERIMENT',
            originalExperiment
        );
        restoreEnv('ELECTRON_OZONE_PLATFORM_HINT', originalOzonePlatformHint);
        restoreEnv('WAYLAND_DISPLAY', originalWaylandDisplay);
    });

    function restoreEnv(key: string, value: string | undefined): void {
        if (value === undefined) {
            delete process.env[key];
            return;
        }

        process.env[key] = value;
    }

    function createTempDir(): string {
        const tempDir = mkdtempSync(
            path.join(tmpdir(), 'iptvnator-recording-')
        );
        tempDirs.push(tempDir);
        return tempDir;
    }

    function startSession(sessionId: string, snapshot: MockSnapshot): void {
        addon.createSession.mockReturnValueOnce(sessionId);
        addon.getSessionSnapshot.mockReturnValueOnce(snapshot);
        service.createSession(BOUNDS, '', 1);
    }

    function snapshot(
        status: EmbeddedMpvSessionStatus,
        overrides: Partial<MockSnapshot> = {}
    ): MockSnapshot {
        return {
            status,
            positionSeconds: 0,
            durationSeconds: null,
            volume: 1,
            streamUrl: 'mock://stream',
            ...overrides,
        };
    }

    it('falls back to the native engine when frame-copy is requested without a helper binary', () => {
        // A stale opt-in (cleaned native build) must not brick embedded MPV:
        // no helper on disk => the engine env flag is ignored, native keeps
        // working, and support does not advertise frame-copy.
        process.env.IPTVNATOR_ENABLE_EMBEDDED_MPV_FRAME_COPY = '1';
        try {
            expect(service.getActiveEngine()).toBe('native');
            expect(mockIsFrameCopyRuntimeUsable).toHaveBeenCalledWith();
            const support = service.getSupport();
            expect(support.engine).not.toBe('frame-copy');
            startSession('s-fallback', snapshot('loading'));
            expect(addon.createSession).toHaveBeenCalled();
        } finally {
            delete process.env.IPTVNATOR_ENABLE_EMBEDDED_MPV_FRAME_COPY;
        }
    });

    it('gates fit on the loaded addon and forwards only valid choices', () => {
        expect(service.getSupport().capabilities?.videoFit).toBe(false);
        addon.setVideoFit = jest.fn();
        expect(service.getSupport().capabilities?.videoFit).toBe(true);
        startSession('fit-session', snapshot('paused'));
        for (const mode of ['original', 'crop', 'stretch'] as const) {
            service.setVideoFit('fit-session', mode);
            expect(addon.setVideoFit).toHaveBeenLastCalledWith(
                'fit-session',
                mode
            );
        }
        expect(() =>
            service.setVideoFit('fit-session', 'invalid' as never)
        ).toThrow('Invalid video fit mode');
        expect(addon.setVideoFit).toHaveBeenCalledTimes(3);
    });

    it('rejects fit on an older native addon', () => {
        expect(() => service.setVideoFit('fit-session', 'crop')).toThrow(
            'does not support video fit'
        );
    });

    it('requires the base embedded-MPV opt-in for unpackaged runs', () => {
        appMock.isPackaged = false;
        delete process.env.IPTVNATOR_ENABLE_EMBEDDED_MPV_EXPERIMENT;

        expect(service.getSupport()).toEqual(
            expect.objectContaining({ supported: false })
        );

        process.env.IPTVNATOR_ENABLE_EMBEDDED_MPV_EXPERIMENT = '1';
        expect(service.getSupport()).toEqual(
            expect.objectContaining({ supported: true })
        );
    });

    (process.platform === 'win32' ? it.skip : it)(
        'falls back to the native engine when the frame-copy runtime probe fails',
        () => {
            process.env.IPTVNATOR_ENABLE_EMBEDDED_MPV_FRAME_COPY = '1';

            try {
                expect(service.getActiveEngine()).toBe('native');
                expect(service.isFrameCopyAvailable()).toBe(false);
                expect(mockIsFrameCopyRuntimeUsable).toHaveBeenCalledWith();
                expect(service.getSupport()).toEqual(
                    expect.objectContaining({
                        engine: 'native',
                        frameCopyAvailable: false,
                        frameCopyUnavailableReason: 'helper-probe-failed',
                    })
                );
            } finally {
                delete process.env.IPTVNATOR_ENABLE_EMBEDDED_MPV_FRAME_COPY;
            }
        }
    );

    describe('frame-copy platform gate', () => {
        const originalArch = process.arch;

        function mockRuntimeUsable(): void {
            mockIsFrameCopyRuntimeUsable.mockReturnValue(true);
            mockGetFrameCopyRuntimeAvailability.mockReturnValue({
                usable: true,
            });
        }

        afterEach(() => {
            Object.defineProperty(process, 'arch', { value: originalArch });
            delete process.env.IPTVNATOR_ENABLE_EMBEDDED_MPV_FRAME_COPY;
        });

        it('activates the frame-copy engine on Linux, even under native Wayland', () => {
            Object.defineProperty(process, 'platform', { value: 'linux' });
            // Native Wayland session (no X11 ozone): blocks the --wid native
            // engine, but the frame-copy helper renders offscreen into shm
            // and must stay available.
            process.env.DISPLAY = ':0';
            process.env.WAYLAND_DISPLAY = 'wayland-0';
            process.env.IPTVNATOR_ENABLE_EMBEDDED_MPV_FRAME_COPY = '1';
            mockRuntimeUsable();

            expect(service.getActiveEngine()).toBe('frame-copy');
            expect(service.isFrameCopyAvailable()).toBe(true);
            expect(service.getSupport()).toEqual(
                expect.objectContaining({
                    supported: true,
                    engine: 'frame-copy',
                    frameCopyAvailable: true,
                })
            );
        });

        it('advertises frame-copy availability while native Wayland blocks the native engine', () => {
            // Pre-opt-in discoverability: without frameCopyAvailable on the
            // unsupported payload the Settings toggle never appears in
            // exactly the states the frame-copy engine exists to fix.
            Object.defineProperty(process, 'platform', { value: 'linux' });
            process.env.DISPLAY = ':0';
            process.env.WAYLAND_DISPLAY = 'wayland-0';
            mockRuntimeUsable();

            const support = service.getSupport();
            expect(support.supported).toBe(false);
            expect(support.reason).toContain('Native Wayland embedding');
            expect(support.frameCopyAvailable).toBe(true);
        });

        it('advertises frame-copy availability when the system mpv executable is missing', () => {
            Object.defineProperty(process, 'platform', { value: 'linux' });
            process.env.DISPLAY = ':0';
            delete process.env.WAYLAND_DISPLAY;
            mockSpawnSync.mockReturnValue({ status: 1 });
            mockRuntimeUsable();

            const support = service.getSupport();
            expect(support.supported).toBe(false);
            expect(support.frameCopyAvailable).toBe(true);
        });

        it('predicts the bare-name mpv probe exactly when getSupport runs it', () => {
            Object.defineProperty(process, 'platform', { value: 'linux' });
            process.env.DISPLAY = ':0';
            delete process.env.WAYLAND_DISPLAY;
            mockSpawnSync.mockClear();
            mockSpawnSync.mockReturnValue({ status: 0 });
            mockRuntimeUsable();

            expect(service.willProbeLinuxMpvExecutable()).toBe(true);
            service.getSupport();
            expect(mockSpawnSync).toHaveBeenCalledWith(
                'mpv',
                ['--version'],
                expect.anything()
            );
            // Cached afterwards: no further probe, so no further wait.
            expect(service.willProbeLinuxMpvExecutable()).toBe(false);
        });

        it('probes mpv again after a missing or a found result is forgotten', () => {
            Object.defineProperty(process, 'platform', { value: 'linux' });
            process.env.DISPLAY = ':0';
            delete process.env.WAYLAND_DISPLAY;
            mockSpawnSync.mockClear();
            mockSpawnSync.mockReturnValue({ status: 1 });
            mockRuntimeUsable();

            expect(service.getSupport().supported).toBe(false);
            service.forgetLinuxMpvExecutableProbe();
            expect(service.willProbeLinuxMpvExecutable()).toBe(true);

            mockSpawnSync.mockReturnValue({ status: 0 });
            service.getSupport();
            expect(mockSpawnSync).toHaveBeenCalledTimes(2);
            expect(service.willProbeLinuxMpvExecutable()).toBe(false);
            service.forgetLinuxMpvExecutableProbe();
            expect(service.willProbeLinuxMpvExecutable()).toBe(true);
        });

        it('reports a missing mpv as inconclusive only while its probe is provisional', () => {
            Object.defineProperty(process, 'platform', { value: 'linux' });
            process.env.DISPLAY = ':0';
            delete process.env.WAYLAND_DISPLAY;
            mockSpawnSync.mockReturnValue({ status: 1 });
            mockRuntimeUsable();

            // The login shell has not answered: mpv is looked up on the
            // inherited PATH.
            service.markLinuxMpvExecutableProbeProvisional();
            expect(service.getSupport()).toEqual(
                expect.objectContaining({
                    supported: false,
                    inconclusive: true,
                })
            );
            expect(service.prepareAddon()).toEqual(
                expect.objectContaining({
                    supported: false,
                    inconclusive: true,
                })
            );

            // It answered: the next probe is a verdict again.
            service.forgetLinuxMpvExecutableProbe();
            const settled = service.getSupport();
            expect(settled.supported).toBe(false);
            expect(settled.reason).toContain('mpv executable');
            expect(settled.inconclusive).toBeUndefined();
        });

        it('keeps every other answer final while the mpv probe is provisional', () => {
            Object.defineProperty(process, 'platform', { value: 'linux' });
            process.env.DISPLAY = ':0';
            delete process.env.WAYLAND_DISPLAY;
            mockSpawnSync.mockReturnValue({ status: 0 });
            mockRuntimeUsable();
            service.markLinuxMpvExecutableProbeProvisional();

            const found = service.getSupport();
            expect(found.supported).toBe(true);
            expect(found.inconclusive).toBeUndefined();

            // mpv is there, the addon is not: the PATH cannot change that.
            addon.isSupported.mockReturnValue(false);
            const unsupported = service.getSupport();
            expect(unsupported.supported).toBe(false);
            expect(unsupported.inconclusive).toBeUndefined();
        });

        it('predicts no probe for the frame-copy engine or native Wayland', () => {
            Object.defineProperty(process, 'platform', { value: 'linux' });
            process.env.DISPLAY = ':0';
            process.env.WAYLAND_DISPLAY = 'wayland-0';
            mockSpawnSync.mockClear();
            mockRuntimeUsable();
            expect(service.willProbeLinuxMpvExecutable()).toBe(false);

            delete process.env.WAYLAND_DISPLAY;
            process.env.IPTVNATOR_ENABLE_EMBEDDED_MPV_FRAME_COPY = '1';
            expect(service.willProbeLinuxMpvExecutable()).toBe(false);
            service.getSupport();
            expect(mockSpawnSync).not.toHaveBeenCalled();
        });

        it('keeps frame-copy supported on Linux without a system mpv executable', () => {
            // The helper links libmpv itself; the mpv-on-PATH probe only
            // binds the native --wid engine.
            Object.defineProperty(process, 'platform', { value: 'linux' });
            process.env.DISPLAY = ':0';
            delete process.env.WAYLAND_DISPLAY;
            process.env.IPTVNATOR_ENABLE_EMBEDDED_MPV_FRAME_COPY = '1';
            mockSpawnSync.mockReturnValue({ status: 1 });
            mockRuntimeUsable();

            expect(service.getSupport()).toEqual(
                expect.objectContaining({
                    supported: true,
                    engine: 'frame-copy',
                })
            );
        });

        it('activates the frame-copy engine on macOS arm64', () => {
            Object.defineProperty(process, 'arch', { value: 'arm64' });
            process.env.IPTVNATOR_ENABLE_EMBEDDED_MPV_FRAME_COPY = '1';
            mockRuntimeUsable();

            expect(service.getActiveEngine()).toBe('frame-copy');
            expect(service.isFrameCopyAvailable()).toBe(true);
        });

        it('supplies the adapter with the runtime mode from the validated Linux capability', () => {
            Object.defineProperty(process, 'platform', { value: 'linux' });
            mockGetFrameCopyRuntimeAvailability.mockReturnValue({
                usable: true,
                profile: 'portable',
                runtimeMode: 'bundled',
                libmpv: '2.3',
                renderApi: 'egl',
            });

            expect(
                (
                    service as unknown as {
                        resolveFrameCopyRuntimeMode(): string | null;
                    }
                ).resolveFrameCopyRuntimeMode()
            ).toBe('bundled');
        });

        it('keeps the frame-copy engine Apple-Silicon-only on macOS', () => {
            Object.defineProperty(process, 'arch', { value: 'x64' });
            process.env.IPTVNATOR_ENABLE_EMBEDDED_MPV_FRAME_COPY = '1';
            mockIsFrameCopyRuntimeUsable.mockReturnValue(false);

            expect(service.getActiveEngine()).toBe('native');
            expect(service.isFrameCopyAvailable()).toBe(false);
        });

        it('skips the native window handle when creating a frame-copy session', () => {
            Object.defineProperty(process, 'platform', { value: 'linux' });
            process.env.IPTVNATOR_ENABLE_EMBEDDED_MPV_FRAME_COPY = '1';
            mockRuntimeUsable();
            const frameCopyAddon = createMockAddon();
            frameCopyAddon.createSession.mockReturnValueOnce('s-fc');
            frameCopyAddon.getSessionSnapshot.mockReturnValueOnce(
                snapshot('loading')
            );
            (
                service as unknown as { frameCopyAdapter: MockAddon }
            ).frameCopyAdapter = frameCopyAddon;

            service.createSession(BOUNDS, '', 1, {
                extraOptions: [],
                autoReconnect: true,
                renderAtVideoSize: true,
            });

            expect(mainWindowGetNativeWindowHandleMock).not.toHaveBeenCalled();
            expect(frameCopyAddon.createSession).toHaveBeenCalledWith(
                Buffer.alloc(0),
                BOUNDS,
                '',
                1,
                [],
                true
            );

            // Dispose while the frame-copy env is still set so teardown
            // dispatches to the adapter that owns the session, not the
            // native addon the outer afterEach shutdown would pick.
            service.disposeSession('s-fc');
            expect(frameCopyAddon.disposeSession).toHaveBeenCalledWith('s-fc');
        });
    });

    describe('native view bounds scaling', () => {
        afterEach(() => {
            delete process.env.IPTVNATOR_ENABLE_EMBEDDED_MPV_FRAME_COPY;
        });

        it('converts CSS bounds to physical pixels for the native engine on scaled displays', () => {
            // Regression for #1145: the win32/linux engines position their
            // child window in physical pixels, so renderer CSS bounds must
            // be multiplied by the display scale before reaching the addon.
            Object.defineProperty(process, 'platform', { value: 'linux' });
            screenGetDisplayMatchingMock.mockReturnValue({ scaleFactor: 1.5 });
            addon.createSession.mockReturnValueOnce('s-scaled');
            addon.getSessionSnapshot.mockReturnValue(snapshot('loading'));

            const cssBounds = { x: 100, y: 40, width: 640, height: 360 };
            service.createSession(cssBounds, '', 1);
            service.setBounds('s-scaled', cssBounds);

            const physicalBounds = { x: 150, y: 60, width: 960, height: 540 };
            expect(addon.createSession).toHaveBeenCalledWith(
                expect.any(Buffer),
                physicalBounds,
                '',
                1,
                []
            );
            expect(addon.setBounds).toHaveBeenCalledWith(
                's-scaled',
                physicalBounds
            );
        });

        it('applies page zoom but not the display scale on macOS', () => {
            // NSView frames are in points (device-independent pixels): only
            // the webContents zoom factor separates them from CSS pixels.
            Object.defineProperty(process, 'platform', { value: 'darwin' });
            screenGetDisplayMatchingMock.mockReturnValue({ scaleFactor: 2 });
            mainWindowGetZoomFactorMock.mockReturnValue(1.25);
            addon.createSession.mockReturnValueOnce('s-zoom');
            addon.getSessionSnapshot.mockReturnValue(snapshot('loading'));

            service.createSession(
                { x: 0, y: 0, width: 100, height: 100 },
                '',
                1
            );

            expect(addon.createSession).toHaveBeenCalledWith(
                expect.any(Buffer),
                { x: 0, y: 0, width: 125, height: 125 },
                '',
                1,
                []
            );
        });

        it('passes frame-copy bounds through unscaled', () => {
            // The frame-copy engine paints into a DOM canvas laid out in CSS
            // pixels; its adapter applies the display scale to the render
            // size itself, so a second scaling pass here would double it.
            Object.defineProperty(process, 'platform', { value: 'linux' });
            process.env.IPTVNATOR_ENABLE_EMBEDDED_MPV_FRAME_COPY = '1';
            mockIsFrameCopyRuntimeUsable.mockReturnValue(true);
            mockGetFrameCopyRuntimeAvailability.mockReturnValue({
                usable: true,
            });
            screenGetDisplayMatchingMock.mockReturnValue({ scaleFactor: 1.5 });
            const frameCopyAddon = createMockAddon();
            frameCopyAddon.createSession.mockReturnValueOnce('s-fc-bounds');
            frameCopyAddon.getSessionSnapshot.mockReturnValue(
                snapshot('loading')
            );
            (
                service as unknown as { frameCopyAdapter: MockAddon }
            ).frameCopyAdapter = frameCopyAddon;

            service.createSession(BOUNDS, '', 1);
            service.setBounds('s-fc-bounds', BOUNDS);

            expect(frameCopyAddon.createSession).toHaveBeenCalledWith(
                Buffer.alloc(0),
                BOUNDS,
                '',
                1,
                [],
                false
            );
            expect(frameCopyAddon.setBounds).toHaveBeenCalledWith(
                's-fc-bounds',
                BOUNDS
            );

            // Dispose while the frame-copy env is still set so teardown
            // dispatches to the adapter that owns the session.
            service.disposeSession('s-fc-bounds');
        });
    });

    it('passes engine stream stats through to the renderer session', async () => {
        startSession('s1', snapshot('playing'));
        addon.getSessionSnapshot.mockReturnValue(
            snapshot('playing', {
                stats: {
                    fps: 50,
                    videoBitrateBps: 6_000_000,
                    videoCodec: 'h264',
                    droppedFrames: 0,
                },
            })
        );

        expect((await service.setVolume('s1', 1))?.stats).toEqual({
            fps: 50,
            videoBitrateBps: 6_000_000,
            videoCodec: 'h264',
            droppedFrames: 0,
        });
    });

    it('passes validated file chapters through to the renderer session', async () => {
        startSession('s1', snapshot('playing'));
        addon.getSessionSnapshot.mockReturnValue(
            snapshot('playing', {
                chapters: [
                    { timeSeconds: 0, title: 'Intro' },
                    { timeSeconds: Number.NaN, title: 'Broken' },
                    { timeSeconds: 1320, title: 'Credits' },
                ],
            })
        );

        expect((await service.setVolume('s1', 1))?.chapters).toEqual([
            { timeSeconds: 0, title: 'Intro' },
            { timeSeconds: 1320, title: 'Credits' },
        ]);
    });

    it('omits the stats key entirely when the engine reports none', async () => {
        // An empty object would make the renderer render an empty popover
        // instead of hiding the info button.
        startSession('s1', snapshot('playing'));
        addon.getSessionSnapshot.mockReturnValue(
            snapshot('playing', { stats: {} })
        );

        expect(await service.setVolume('s1', 1)).not.toHaveProperty('stats');
    });

    it('seekBy forwards the delta to the addon as a relative seek and refreshes the snapshot', () => {
        startSession('s1', snapshot('playing', { positionSeconds: 10 }));
        addon.getSessionSnapshot.mockReturnValue(
            snapshot('playing', { positionSeconds: 15.4 })
        );

        const updated = service.seekBy('s1', 5);

        expect(addon.seekBy).toHaveBeenCalledWith('s1', 5);
        expect(addon.seek).not.toHaveBeenCalled();
        expect(updated?.positionSeconds).toBe(15);
    });

    it('seekBy falls back to a zero-clamped absolute seek from the addon snapshot when the addon lacks seekBy', () => {
        delete addon.seekBy;
        startSession('s1', snapshot('playing', { positionSeconds: 10 }));
        addon.getSessionSnapshot.mockReturnValue(
            snapshot('playing', { positionSeconds: 12.5 })
        );

        service.seekBy('s1', -30);
        expect(addon.seek).toHaveBeenCalledWith('s1', 0);

        service.seekBy('s1', 5);
        expect(addon.seek).toHaveBeenLastCalledWith('s1', 17.5);
    });

    it('seekBy ignores a non-finite delta instead of sending it to mpv', () => {
        startSession('s1', snapshot('playing', { positionSeconds: 10 }));
        addon.getSessionSnapshot.mockReturnValue(
            snapshot('playing', { positionSeconds: 10 })
        );

        service.seekBy('s1', Number.NaN);

        expect(addon.seekBy).not.toHaveBeenCalled();
        expect(addon.seek).not.toHaveBeenCalled();
    });

    it('does not acquire a blocker for a loading session', () => {
        startSession('s1', snapshot('loading'));
        expect(powerSaveBlockerMock.start).not.toHaveBeenCalled();
    });

    it('disposes sessions when the renderer reloads or crashes', () => {
        // Angular teardown never runs on a renderer crash or hard reload, so
        // the main process must reap sessions itself — otherwise native mpv
        // handles / frame-copy helper processes leak until app shutdown.
        startSession('s1', snapshot('playing'));
        addon.getSessionSnapshot.mockReturnValue(snapshot('playing'));

        const handlers = new Map<string, (...args: unknown[]) => void>(
            mainWindowWebContentsOnMock.mock.calls.map(
                ([event, handler]: [string, (...args: unknown[]) => void]) => [
                    event,
                    handler,
                ]
            )
        );
        expect([...handlers.keys()]).toEqual(
            expect.arrayContaining(['render-process-gone', 'did-navigate'])
        );

        const consoleWarnSpy = jest.spyOn(console, 'warn').mockImplementation();
        handlers.get('did-navigate')?.();
        expect(addon.disposeSession).toHaveBeenCalledWith('s1');

        // A crash after everything is already disposed must be a no-op.
        addon.disposeSession.mockClear();
        handlers.get('render-process-gone')?.(undefined, {
            reason: 'crashed',
        });
        expect(addon.disposeSession).not.toHaveBeenCalled();
        consoleWarnSpy.mockRestore();
    });

    it('disposes sessions when the window closes and rewatches a recreated window', () => {
        // On macOS closing the last window keeps the app alive, so neither
        // Angular teardown nor will-quit stops playback (#2071).
        const consoleWarnSpy = jest.spyOn(console, 'warn').mockImplementation();
        const handlersOf = (on: jest.Mock) =>
            new Map<string, (...args: unknown[]) => void>(
                on.mock.calls.map(
                    ([event, handler]: [
                        string,
                        (...args: unknown[]) => void,
                    ]) => [event, handler]
                )
            );
        const originalWebContents = mainWindowMock.webContents;
        try {
            startSession('s1', snapshot('playing'));
            addon.getSessionSnapshot.mockReturnValue(snapshot('playing'));

            expect(powerSaveBlockerMock.start).toHaveBeenCalled();

            // Electron emits `destroyed` while the BrowserWindow still looks
            // alive, and sending to the dead WebContents throws.
            const watchedHandlers = handlersOf(mainWindowWebContentsOnMock);
            mainWindowMock.webContents = {
                ...originalWebContents,
                isDestroyed: () => true,
                send: jest.fn(() => {
                    throw new Error('Object has been destroyed');
                }),
            } as typeof originalWebContents;
            watchedHandlers.get('destroyed')?.();
            expect(addon.disposeSession).toHaveBeenCalledWith('s1');
            // The display may sleep again once playback is gone.
            expect(powerSaveBlockerMock.stop).toHaveBeenCalled();

            // The Dock `activate` path creates a new window and WebContents.
            const recreatedOn = jest.fn();
            mainWindowMock.webContents = {
                ...originalWebContents,
                on: recreatedOn,
            };
            addon.disposeSession.mockClear();
            startSession('s2', snapshot('playing'));
            addon.getSessionSnapshot.mockReturnValue(snapshot('playing'));

            const recreated = handlersOf(recreatedOn);
            expect([...recreated.keys()]).toEqual(
                expect.arrayContaining([
                    'render-process-gone',
                    'did-navigate',
                    'destroyed',
                ])
            );
            recreated.get('destroyed')?.();
            expect(addon.disposeSession).toHaveBeenCalledWith('s2');
        } finally {
            mainWindowMock.webContents = originalWebContents;
            consoleWarnSpy.mockRestore();
        }
    });

    it('keeps the polling timer alive when refreshing a session throws', () => {
        jest.useFakeTimers();
        const consoleErrorSpy = jest
            .spyOn(console, 'error')
            .mockImplementation();

        try {
            startSession('s1', snapshot('playing'));
            startSession('s2', snapshot('playing'));

            // s1 keeps failing while s2 stays healthy: the healthy session
            // must not reset the log suppression for the failing one.
            addon.getSessionSnapshot.mockImplementation((sessionId: string) => {
                if (sessionId === 's1') {
                    throw new Error('addon crashed');
                }
                return snapshot('playing');
            });

            // Three poll ticks: nothing may escape the interval callback,
            // and the failure is logged once instead of at poll rate.
            expect(() => jest.advanceTimersByTime(1500)).not.toThrow();
            expect(consoleErrorSpy).toHaveBeenCalledTimes(1);

            // Once the addon recovers, session updates flow again.
            addon.getSessionSnapshot.mockImplementation(() =>
                snapshot('playing', { positionSeconds: 42 })
            );
            mainWindowSendMock.mockClear();
            jest.advanceTimersByTime(500);
            expect(mainWindowSendMock).toHaveBeenCalled();

            // A recovered session that fails again logs once more (one line
            // per session per failure streak, not one per service lifetime).
            addon.getSessionSnapshot.mockImplementation(() => {
                throw new Error('addon crashed again');
            });
            jest.advanceTimersByTime(1000);
            expect(consoleErrorSpy).toHaveBeenCalledTimes(3);
        } finally {
            consoleErrorSpy.mockRestore();
        }
    });

    it('suppresses session updates while the snapshot content is unchanged', () => {
        jest.useFakeTimers();
        startSession('s1', snapshot('playing'));

        // Identical snapshot on every poll tick: only the refresh timestamp
        // differs, which must not count as a change.
        addon.getSessionSnapshot.mockImplementation(() => snapshot('playing'));
        mainWindowSendMock.mockClear();
        jest.advanceTimersByTime(2000);
        expect(mainWindowSendMock).not.toHaveBeenCalled();

        addon.getSessionSnapshot.mockImplementation(() =>
            snapshot('playing', { positionSeconds: 1 })
        );
        jest.advanceTimersByTime(500);
        expect(mainWindowSendMock).toHaveBeenCalledTimes(1);
    });

    it('acquires a single prevent-display-sleep blocker once a session is playing', () => {
        startSession('s1', snapshot('loading'));

        addon.getSessionSnapshot.mockReturnValueOnce(snapshot('playing'));
        service.setPaused('s1', false);

        expect(powerSaveBlockerMock.start).toHaveBeenCalledTimes(1);
        expect(powerSaveBlockerMock.start).toHaveBeenCalledWith(
            'prevent-display-sleep'
        );

        // Subsequent refreshes while still playing must not start a second blocker.
        addon.getSessionSnapshot.mockReturnValueOnce(snapshot('playing'));
        service.setPaused('s1', false);
        expect(powerSaveBlockerMock.start).toHaveBeenCalledTimes(1);
    });

    it('releases the blocker when the session transitions to paused', () => {
        startSession('s1', snapshot('playing'));
        expect(powerSaveBlockerMock.start).toHaveBeenCalledTimes(1);

        addon.getSessionSnapshot.mockReturnValueOnce(snapshot('paused'));
        service.setPaused('s1', true);

        expect(powerSaveBlockerMock.stop).toHaveBeenCalledTimes(1);
        expect(powerSaveBlockerMock.stop).toHaveBeenCalledWith(1);
    });

    it('releases the blocker when MPV reports playback ended', () => {
        startSession('s1', snapshot('playing'));
        expect(powerSaveBlockerMock.start).toHaveBeenCalledTimes(1);

        addon.getSessionSnapshot.mockReturnValueOnce(snapshot('ended'));
        service.setPaused('s1', false);

        expect(powerSaveBlockerMock.stop).toHaveBeenCalledTimes(1);
        expect(powerSaveBlockerMock.stop).toHaveBeenCalledWith(1);
    });

    it('keeps the blocker held while any other session is still playing', () => {
        startSession('s1', snapshot('playing'));
        startSession('s2', snapshot('playing'));

        // Only one blocker for both sessions.
        expect(powerSaveBlockerMock.start).toHaveBeenCalledTimes(1);

        // s1 pauses — s2 still playing, so do not release.
        addon.getSessionSnapshot.mockReturnValueOnce(snapshot('paused'));
        service.setPaused('s1', true);
        expect(powerSaveBlockerMock.stop).not.toHaveBeenCalled();

        // s2 pauses — now there is nothing playing.
        addon.getSessionSnapshot.mockReturnValueOnce(snapshot('paused'));
        service.setPaused('s2', true);
        expect(powerSaveBlockerMock.stop).toHaveBeenCalledTimes(1);
    });

    it('releases the blocker when the playing session is disposed', () => {
        startSession('s1', snapshot('playing'));
        expect(powerSaveBlockerMock.start).toHaveBeenCalledTimes(1);

        service.disposeSession('s1');

        expect(addon.disposeSession).toHaveBeenCalledWith('s1');
        expect(powerSaveBlockerMock.stop).toHaveBeenCalledTimes(1);
    });

    it('releases the blocker on shutdown', () => {
        startSession('s1', snapshot('playing'));
        expect(powerSaveBlockerMock.start).toHaveBeenCalledTimes(1);

        service.shutdown();

        expect(powerSaveBlockerMock.stop).toHaveBeenCalled();
    });

    it('skips powerSaveBlocker.stop if the assertion was already cleared externally', () => {
        startSession('s1', snapshot('playing'));
        powerSaveBlockerMock.isStarted.mockReturnValue(false);

        addon.getSessionSnapshot.mockReturnValueOnce(snapshot('paused'));
        service.setPaused('s1', true);

        expect(powerSaveBlockerMock.stop).not.toHaveBeenCalled();
    });

    it('reports recording support when the addon exposes recording methods', () => {
        expect(service.getSupport().capabilities?.recording).toBe(true);
    });

    it.each<NodeJS.Platform>(['darwin', 'win32', 'linux'])(
        'reports embedded MPV support on %s when the addon is already loaded',
        (platform) => {
            delete process.env.WAYLAND_DISPLAY;
            Object.defineProperty(process, 'platform', {
                value: platform,
            });

            expect(service.getSupport()).toEqual(
                expect.objectContaining({
                    supported: true,
                    platform,
                })
            );
        }
    );

    it('reports Linux Wayland as unsupported unless Electron is using X11/Xwayland', () => {
        Object.defineProperty(process, 'platform', {
            value: 'linux',
        });
        process.env.DISPLAY = ':0';
        process.env.WAYLAND_DISPLAY = 'wayland-0';

        const support = service.getSupport();

        expect(support.supported).toBe(false);
        expect(support.reason).toContain('Native Wayland embedding');
    });

    it('does not treat the ozone platform hint env as proof that Electron is using X11', () => {
        Object.defineProperty(process, 'platform', {
            value: 'linux',
        });
        process.env.DISPLAY = ':0';
        process.env.WAYLAND_DISPLAY = 'wayland-0';
        process.env.ELECTRON_OZONE_PLATFORM_HINT = 'x11';

        expect(service.getSupport().supported).toBe(false);
    });

    it('reports Linux Wayland as supported when X11 ozone is requested', () => {
        Object.defineProperty(process, 'platform', {
            value: 'linux',
        });
        process.env.DISPLAY = ':0';
        process.env.WAYLAND_DISPLAY = 'wayland-0';
        commandLineMock.getSwitchValue.mockReturnValue('x11');

        expect(service.getSupport()).toEqual(
            expect.objectContaining({
                supported: true,
                platform: 'linux',
            })
        );
    });

    it('reports Linux as unsupported when the mpv executable is missing', () => {
        Object.defineProperty(process, 'platform', {
            value: 'linux',
        });
        delete process.env.WAYLAND_DISPLAY;
        mockSpawnSync.mockReturnValueOnce({
            status: null,
            error: Object.assign(new Error('not found'), { code: 'ENOENT' }),
        });

        const support = service.getSupport();

        expect(support.supported).toBe(false);
        expect(support.reason).toContain('requires the mpv executable on PATH');
        expect(mockSpawnSync).toHaveBeenCalledWith('mpv', ['--version'], {
            stdio: 'ignore',
            timeout: 3000,
        });
    });

    it.each([
        ['Flatpak', 'FLATPAK_ID', 'com.fourgray.iptvnator'],
        ['Snap', 'SNAP', '/snap/iptvnator/1'],
    ])(
        'explains that %s sandboxes cannot use a system mpv instead of asking to install it',
        (_label, envKey, envValue) => {
            Object.defineProperty(process, 'platform', {
                value: 'linux',
            });
            delete process.env.WAYLAND_DISPLAY;
            const originalValue = process.env[envKey];
            process.env[envKey] = envValue;
            mockSpawnSync.mockReturnValueOnce({
                status: null,
                error: Object.assign(new Error('not found'), {
                    code: 'ENOENT',
                }),
            });

            try {
                const support = service.getSupport();

                expect(support.supported).toBe(false);
                expect(support.reason).toContain('sandboxed Flatpak/Snap');
                expect(support.reason).not.toContain('Install the mpv package');
            } finally {
                restoreEnv(envKey, originalValue);
            }
        }
    );

    it('caches the Linux mpv executable probe result', () => {
        Object.defineProperty(process, 'platform', {
            value: 'linux',
        });
        delete process.env.WAYLAND_DISPLAY;

        service.getSupport();
        service.getSupport();

        expect(mockSpawnSync).toHaveBeenCalledTimes(1);
        expect(mockSpawnSync).toHaveBeenCalledWith('mpv', ['--version'], {
            stdio: 'ignore',
            timeout: 3000,
        });
    });

    it('rejects Electron native Wayland placeholder handles before calling the addon', () => {
        Object.defineProperty(process, 'platform', {
            value: 'linux',
        });
        process.env.DISPLAY = ':0';
        process.env.WAYLAND_DISPLAY = 'wayland-0';
        mainWindowGetNativeWindowHandleMock.mockReturnValueOnce(
            Buffer.from([1, 0, 0, 0])
        );

        expect(() => service.createSession(BOUNDS, '', 1)).toThrow(
            'Embedded MPV on Linux requires Electron to run under X11 or Xwayland.'
        );
        expect(addon.createSession).not.toHaveBeenCalled();
    });

    it('rejects 64-bit Electron native Wayland placeholder handles before calling the addon', () => {
        Object.defineProperty(process, 'platform', {
            value: 'linux',
        });
        process.env.DISPLAY = ':0';
        process.env.WAYLAND_DISPLAY = 'wayland-0';
        mainWindowGetNativeWindowHandleMock.mockReturnValueOnce(
            Buffer.alloc(8)
        );

        expect(() => service.createSession(BOUNDS, '', 1)).toThrow(
            'Embedded MPV on Linux requires Electron to run under X11 or Xwayland.'
        );
        expect(addon.createSession).not.toHaveBeenCalled();
    });

    it.each([
        {
            platform: 'darwin' as NodeJS.Platform,
            runtimeFile: path.join('lib', 'libmpv.2.dylib'),
        },
        {
            platform: 'win32' as NodeJS.Platform,
            runtimeFile: path.join('lib', 'mpv-2.dll'),
        },
        {
            platform: 'win32' as NodeJS.Platform,
            runtimeFile: path.join('lib', 'libmpv-2.dll'),
        },
    ])(
        'loads the addon after validating the $platform runtime file exists',
        ({ platform, runtimeFile }) => {
            delete process.env.WAYLAND_DISPLAY;
            Object.defineProperty(process, 'platform', {
                value: platform,
            });
            const nativeDir = createTempDir();
            const addonPath = path.join(nativeDir, 'embedded_mpv.node');
            const runtimePath = path.join(nativeDir, runtimeFile);
            mkdirSync(path.dirname(runtimePath), { recursive: true });
            writeFileSync(addonPath, '');
            writeFileSync(runtimePath, '');
            const loadAddonModule = jest.fn().mockReturnValue(addon);

            Object.assign(service as unknown as Record<string, unknown>, {
                addon: null,
                addonLoadError: null,
                loadAddonModule,
                getAddonCandidatePaths: () => [addonPath],
            });

            expect(service.getSupport()).toEqual(
                expect.objectContaining({
                    supported: true,
                    platform,
                })
            );
            expect(loadAddonModule).toHaveBeenCalledWith(addonPath);
        }
    );

    it('loads the Linux addon without bundled libmpv runtime files', () => {
        delete process.env.WAYLAND_DISPLAY;
        Object.defineProperty(process, 'platform', {
            value: 'linux',
        });
        const nativeDir = createTempDir();
        const addonPath = path.join(nativeDir, 'embedded_mpv.node');
        writeFileSync(addonPath, '');
        const loadAddonModule = jest.fn().mockReturnValue(addon);

        Object.assign(service as unknown as Record<string, unknown>, {
            addon: null,
            addonLoadError: null,
            loadAddonModule,
            getAddonCandidatePaths: () => [addonPath],
        });

        expect(service.getSupport()).toEqual(
            expect.objectContaining({
                supported: true,
                platform: 'linux',
            })
        );
        expect(loadAddonModule).toHaveBeenCalledWith(addonPath);
        expect(mockSpawnSync).toHaveBeenCalledWith('mpv', ['--version'], {
            stdio: 'ignore',
            timeout: 3000,
        });
    });

    it('loads the addon before reporting support capabilities', () => {
        const loadAddonModule = jest.fn().mockReturnValue(addon);
        Object.assign(service as unknown as Record<string, unknown>, {
            addon: null,
            addonLoadError: null,
            loadAddonModule,
            getAddonCandidatePaths: () => [__filename],
            getMissingRuntimeReason: () => null,
        });

        const support = service.getSupport();

        expect(loadAddonModule).toHaveBeenCalledWith(__filename);
        expect(support.supported).toBe(true);
        expect(support.capabilities?.recording).toBe(true);
    });

    it('starts recording to a sanitized reserved unique ts file in the requested directory', () => {
        jest.useFakeTimers();
        jest.setSystemTime(new Date(2026, 4, 9, 10, 11, 12));
        const directory = createTempDir();
        startSession('s1', snapshot('playing'));

        const targetPath = path.join(directory, 'News_Live-20260509-101112.ts');
        addon.getSessionSnapshot.mockReturnValueOnce(
            snapshot('playing', {
                recording: {
                    active: true,
                    targetPath,
                    startedAt: '2026-05-09T08:11:12.000Z',
                },
            })
        );

        const updated = service.startRecording('s1', {
            directory,
            title: 'News/Live',
        });

        expect(addon.startRecording).toHaveBeenCalledWith('s1', targetPath);
        expect(existsSync(targetPath)).toBe(true);
        expect(updated?.recording?.active).toBe(true);
        expect(updated?.recording?.targetPath).toBe(targetPath);
    });

    it('reserves the next unique recording path when the first candidate exists', () => {
        jest.useFakeTimers();
        jest.setSystemTime(new Date(2026, 4, 9, 10, 11, 12));
        const directory = createTempDir();
        const firstCandidate = path.join(
            directory,
            'News_Live-20260509-101112.ts'
        );
        const reservedCandidate = path.join(
            directory,
            'News_Live-20260509-101112-2.ts'
        );
        writeFileSync(firstCandidate, 'existing recording');
        startSession('s1', snapshot('playing'));

        addon.getSessionSnapshot.mockReturnValueOnce(
            snapshot('playing', {
                recording: {
                    active: true,
                    targetPath: reservedCandidate,
                },
            })
        );

        service.startRecording('s1', {
            directory,
            title: 'News/Live',
        });

        expect(addon.startRecording).toHaveBeenCalledWith(
            's1',
            reservedCandidate
        );
        expect(existsSync(firstCandidate)).toBe(true);
        expect(existsSync(reservedCandidate)).toBe(true);
    });

    it('stops recording and keeps the last target path in the session snapshot', () => {
        const targetPath = '/tmp/News_Live-20260509-101112.ts';
        startSession(
            's1',
            snapshot('playing', {
                recording: {
                    active: true,
                    targetPath,
                    startedAt: '2026-05-09T08:11:12.000Z',
                },
            })
        );
        addon.getSessionSnapshot.mockReturnValueOnce(
            snapshot('playing', {
                recording: {
                    active: false,
                    targetPath,
                },
            })
        );

        const updated = service.stopRecording('s1');

        expect(addon.stopRecording).toHaveBeenCalledWith('s1');
        expect(updated?.recording?.active).toBe(false);
        expect(updated?.recording?.targetPath).toBe(targetPath);
    });

    it('preserves the recording target path when disposing an active recording session', () => {
        const targetPath = '/tmp/News_Live-20260509-101112.ts';
        startSession(
            's1',
            snapshot('playing', {
                recording: {
                    active: true,
                    targetPath,
                    startedAt: '2026-05-09T08:11:12.000Z',
                },
            })
        );
        addon.getSessionSnapshot.mockReturnValueOnce(
            snapshot('playing', {
                recording: {
                    active: true,
                    targetPath,
                    startedAt: '2026-05-09T08:11:12.000Z',
                },
            })
        );

        const disposed = service.disposeSession('s1');

        expect(addon.disposeSession).toHaveBeenCalledWith('s1');
        expect(disposed?.recording).toEqual({
            active: false,
            targetPath,
        });
        expect(mainWindowSendMock).toHaveBeenLastCalledWith(
            'EMBEDDED_MPV_SESSION_UPDATE',
            expect.objectContaining({
                recording: {
                    active: false,
                    targetPath,
                },
            })
        );
    });

    it('still broadcasts a closed session when native dispose throws', () => {
        startSession('s1', snapshot('playing'));
        addon.disposeSession.mockImplementationOnce(() => {
            throw new Error('native dispose failed');
        });

        const disposed = service.disposeSession('s1');

        expect(disposed?.status).toBe('closed');
        expect(mainWindowSendMock).toHaveBeenLastCalledWith(
            'EMBEDDED_MPV_SESSION_UPDATE',
            expect.objectContaining({ id: 's1', status: 'closed' })
        );
        // The session is removed from the registry despite the addon failure.
        expect(service.disposeSession('s1')).toBeNull();
    });
});
