jest.mock('electron', () => ({
    ipcMain: {
        handle: jest.fn(),
    },
}));

const mockEmbeddedMpvService = {
    createSession: jest.fn(),
    prepareAddon: jest.fn(),
    getSupport: jest.fn(),
    willProbeLinuxMpvExecutable: jest.fn(() => false),
    forgetLinuxMpvExecutableProbe: jest.fn(),
    markLinuxMpvExecutableProbeProvisional: jest.fn(),
    setPaused: jest.fn(),
    setFrameVisible: jest.fn(),
    setVideoFit: jest.fn(),
    setPictureAdjustments: jest.fn(),
    loadPlayback: jest.fn(),
};
const mockResolveHlsRedirect = jest.fn(
    async (playback: { streamUrl: string }) => playback
);
jest.mock('../services/embedded-mpv-hls-redirect', () => ({
    resolveHlsRedirectForEmbeddedMpv: (playback: { streamUrl: string }) =>
        mockResolveHlsRedirect(playback),
}));
const mockAdaptUserAgent = jest.fn(async <T>(request: T) => request);
jest.mock('./external-player-playback-request', () => ({
    adaptExternalStreamUserAgent: (request: unknown) =>
        mockAdaptUserAgent(request),
}));
const mockSessionOptions = {
    extraOptions: ['network-timeout=10', 'hwdec=no', 'sid=auto'],
    autoReconnect: false,
};

jest.mock('../services/embedded-mpv-native.service', () => ({
    EmbeddedMpvNativeService: class {},
    embeddedMpvNativeService: mockEmbeddedMpvService,
}));
jest.mock('../services/embedded-mpv-session-options', () => ({
    readEmbeddedMpvSessionOptions: () => mockSessionOptions,
}));
const mockWaitForLoginShellPath = jest.fn(() => Promise.resolve(true));
let settleLookup: () => void = () => undefined;
let mockLookupSettled = Promise.resolve();
jest.mock('../startup/login-shell-path', () => ({
    waitForLoginShellPath: () => mockWaitForLoginShellPath(),
    whenLoginShellPathSettled: () => mockLookupSettled,
}));

import { ipcMain } from 'electron';
import {
    EMBEDDED_MPV_CREATE_SESSION,
    EMBEDDED_MPV_LOAD_PLAYBACK,
    EMBEDDED_MPV_PREPARE,
    EMBEDDED_MPV_SET_FRAME_VISIBLE,
    EMBEDDED_MPV_SET_PAUSED,
    EMBEDDED_MPV_SET_PICTURE_ADJUSTMENTS,
    EMBEDDED_MPV_SET_VIDEO_FIT,
    EMBEDDED_MPV_SUPPORT,
} from '@iptvnator/shared/interfaces';
import './embedded-mpv.events';

function getIpcMainHandler(
    channel: string
): (...args: unknown[]) => Promise<unknown> {
    const handleMock = ipcMain.handle as unknown as jest.Mock;
    const calls = handleMock.mock.calls as Array<
        [string, (...args: unknown[]) => Promise<unknown>]
    >;
    const match = calls.find(
        ([registeredChannel]) => registeredChannel === channel
    );

    if (!match) {
        throw new Error(`Missing ipcMain handler for ${channel}`);
    }

    return match[1];
}

describe('EmbeddedMpvEvents IPC handlers', () => {
    beforeEach(() => {
        mockEmbeddedMpvService.createSession.mockReset();
        mockEmbeddedMpvService.getSupport.mockReset();
        mockEmbeddedMpvService.setPaused.mockReset();
    });

    it('loads the redirect-resolved playback into the session', async () => {
        mockEmbeddedMpvService.loadPlayback.mockReset();
        mockResolveHlsRedirect.mockImplementationOnce(async (playback) => ({
            ...playback,
            streamUrl: 'https://cdn.example.net/master.m3u8',
        }));
        const handler = getIpcMainHandler(EMBEDDED_MPV_LOAD_PLAYBACK);

        await handler({}, 'load-session', {
            streamUrl: 'https://redirect.example.com/channel',
            title: 'Channel',
        });

        expect(mockEmbeddedMpvService.loadPlayback).toHaveBeenCalledWith(
            'load-session',
            {
                streamUrl: 'https://cdn.example.net/master.m3u8',
                title: 'Channel',
            },
            {
                streamUrl: 'https://redirect.example.com/channel',
                title: 'Channel',
            }
        );
    });

    it('plays and reconnects with the short MAG UA a stream server demands', async () => {
        mockEmbeddedMpvService.loadPlayback.mockReset();
        mockResolveHlsRedirect.mockClear();
        const shortUa = 'MAG200 stbapp ver: 2 rev: 250';
        mockAdaptUserAgent.mockImplementationOnce(async (request) => ({
            ...(request as object),
            userAgent: shortUa,
            headers: { Cookie: 'mac=00:1A:79:00:00:01', 'User-Agent': shortUa },
        }));
        const handler = getIpcMainHandler(EMBEDDED_MPV_LOAD_PLAYBACK);

        await handler({}, 'ua-session', {
            streamUrl: 'http://stream.example.com/live/1',
            title: 'Channel',
            userAgent: 'Mozilla/5.0 (QtEmbedded; U; Linux; C) MAG250',
            headers: {
                Cookie: 'mac=00:1A:79:00:00:01',
                'User-Agent': 'Mozilla/5.0 (QtEmbedded; U; Linux; C) MAG250',
            },
        });

        const adapted = {
            streamUrl: 'http://stream.example.com/live/1',
            title: 'Channel',
            userAgent: shortUa,
            headers: { Cookie: 'mac=00:1A:79:00:00:01', 'User-Agent': shortUa },
        };
        expect(mockResolveHlsRedirect).toHaveBeenCalledWith(adapted);
        expect(mockEmbeddedMpvService.loadPlayback).toHaveBeenCalledWith(
            'ua-session',
            adapted,
            adapted
        );
    });

    it('never probes a DRM stream for its User-Agent', async () => {
        mockEmbeddedMpvService.loadPlayback.mockReset();
        mockAdaptUserAgent.mockClear();
        const playback = {
            streamUrl: 'https://example.com/manifest.mpd',
            title: 'DRM',
            drm: { type: 'clearkey', keys: {} },
        };
        const handler = getIpcMainHandler(EMBEDDED_MPV_LOAD_PLAYBACK);

        await handler({}, 'drm-session', playback);

        expect(mockAdaptUserAgent).not.toHaveBeenCalled();
        expect(mockEmbeddedMpvService.loadPlayback).toHaveBeenCalledWith(
            'drm-session',
            playback,
            playback
        );
    });

    it('drops a slow redirect lookup once a newer load was requested', async () => {
        mockEmbeddedMpvService.loadPlayback.mockReset();
        let finishSlow: () => void = () => undefined;
        mockResolveHlsRedirect.mockImplementationOnce(
            (playback) =>
                new Promise((resolve) => {
                    finishSlow = () => resolve(playback);
                })
        );
        const handler = getIpcMainHandler(EMBEDDED_MPV_LOAD_PLAYBACK);

        const slow = handler({}, 'zap-session', {
            streamUrl: 'https://example.com/a',
            title: 'A',
        });
        await handler({}, 'zap-session', {
            streamUrl: 'https://example.com/b',
            title: 'B',
        });
        finishSlow();
        await slow;

        expect(mockEmbeddedMpvService.loadPlayback).toHaveBeenCalledTimes(1);
        expect(mockEmbeddedMpvService.loadPlayback).toHaveBeenCalledWith(
            'zap-session',
            { streamUrl: 'https://example.com/b', title: 'B' },
            { streamUrl: 'https://example.com/b', title: 'B' }
        );
    });

    it('registers fit IPC and forwards the selected mode and session identity', async () => {
        mockEmbeddedMpvService.setVideoFit.mockReturnValue(null);
        const handler = getIpcMainHandler(EMBEDDED_MPV_SET_VIDEO_FIT);
        await expect(handler({}, 'fit-session', 'crop')).resolves.toBeNull();
        expect(mockEmbeddedMpvService.setVideoFit).toHaveBeenCalledWith(
            'fit-session',
            'crop'
        );
    });

    describe('support checks and the login shell PATH', () => {
        beforeEach(() => {
            // A lookup of its own per test: the pending re-probe of one test
            // must not answer for the next.
            mockLookupSettled = new Promise<void>((resolve) => {
                settleLookup = resolve;
            });
            mockEmbeddedMpvService.forgetLinuxMpvExecutableProbe.mockClear();
            mockEmbeddedMpvService.markLinuxMpvExecutableProbeProvisional.mockClear();
        });

        afterEach(() => {
            mockWaitForLoginShellPath.mockClear();
            mockEmbeddedMpvService.willProbeLinuxMpvExecutable.mockReset();
            mockEmbeddedMpvService.willProbeLinuxMpvExecutable.mockReturnValue(
                false
            );
        });

        it.each([EMBEDDED_MPV_SUPPORT, EMBEDDED_MPV_PREPARE])(
            '%s waits for the lookup before the bare-name mpv probe',
            async (channel) => {
                mockEmbeddedMpvService.willProbeLinuxMpvExecutable.mockReturnValue(
                    true
                );
                let settle: (settled: boolean) => void = () => undefined;
                mockWaitForLoginShellPath.mockReturnValueOnce(
                    new Promise<boolean>((resolve) => {
                        settle = resolve;
                    })
                );
                mockEmbeddedMpvService.getSupport.mockReturnValue({
                    supported: true,
                });
                mockEmbeddedMpvService.prepareAddon.mockReturnValue({
                    supported: true,
                });

                const support = getIpcMainHandler(channel)({});
                await new Promise<void>((resolve) => setImmediate(resolve));
                expect(
                    mockEmbeddedMpvService.getSupport
                ).not.toHaveBeenCalled();
                expect(
                    mockEmbeddedMpvService.prepareAddon
                ).not.toHaveBeenCalled();

                settle(true);
                await expect(support).resolves.toEqual({ supported: true });
                expect(
                    mockEmbeddedMpvService.forgetLinuxMpvExecutableProbe
                ).not.toHaveBeenCalled();
                // The probe saw the login shell PATH: its answer is final.
                expect(
                    mockEmbeddedMpvService.markLinuxMpvExecutableProbeProvisional
                ).not.toHaveBeenCalled();
            }
        );

        it('re-probes mpv once a lookup that ran out finally answers', async () => {
            mockEmbeddedMpvService.willProbeLinuxMpvExecutable.mockReturnValue(
                true
            );
            mockWaitForLoginShellPath.mockResolvedValueOnce(false);
            mockEmbeddedMpvService.getSupport.mockReturnValue({
                supported: false,
            });

            await expect(
                getIpcMainHandler(EMBEDDED_MPV_SUPPORT)({})
            ).resolves.toEqual({ supported: false });
            // The service is told before it probes, so the answer of this
            // very check is already marked as not final.
            const { markLinuxMpvExecutableProbeProvisional, getSupport } =
                mockEmbeddedMpvService;
            expect(
                markLinuxMpvExecutableProbeProvisional
            ).toHaveBeenCalledTimes(1);
            expect(
                markLinuxMpvExecutableProbeProvisional.mock
                    .invocationCallOrder[0]
            ).toBeLessThan(getSupport.mock.invocationCallOrder[0]);
            expect(
                mockEmbeddedMpvService.forgetLinuxMpvExecutableProbe
            ).not.toHaveBeenCalled();

            settleLookup();
            await new Promise<void>((resolve) => setImmediate(resolve));
            expect(
                mockEmbeddedMpvService.forgetLinuxMpvExecutableProbe
            ).toHaveBeenCalledTimes(1);
        });

        it('still re-probes when the check on the inherited PATH throws', async () => {
            const consoleErrorSpy = jest
                .spyOn(console, 'error')
                .mockImplementation();
            mockEmbeddedMpvService.willProbeLinuxMpvExecutable.mockReturnValue(
                true
            );
            mockWaitForLoginShellPath.mockResolvedValueOnce(false);
            mockEmbeddedMpvService.getSupport.mockImplementation(() => {
                throw new Error('probe failed');
            });

            try {
                await expect(
                    getIpcMainHandler(EMBEDDED_MPV_SUPPORT)({})
                ).rejects.toThrow('probe failed');
                // Otherwise the provisional state would outlive the lookup.
                settleLookup();
                await new Promise<void>((resolve) => setImmediate(resolve));
                expect(
                    mockEmbeddedMpvService.forgetLinuxMpvExecutableProbe
                ).toHaveBeenCalledTimes(1);
            } finally {
                consoleErrorSpy.mockRestore();
            }
        });

        it('does not wait when no probe runs, nor for session calls', async () => {
            mockEmbeddedMpvService.getSupport.mockReturnValue({
                supported: true,
                engine: 'frame-copy',
            });
            mockEmbeddedMpvService.createSession.mockReturnValue({ id: 's' });

            await getIpcMainHandler(EMBEDDED_MPV_SUPPORT)({});
            await getIpcMainHandler(EMBEDDED_MPV_CREATE_SESSION)(
                {},
                { x: 0, y: 0, width: 1, height: 1 }
            );

            expect(mockWaitForLoginShellPath).not.toHaveBeenCalled();
        });
    });

    it('forwards frame visibility and rejects a malformed request', async () => {
        const handler = getIpcMainHandler(EMBEDDED_MPV_SET_FRAME_VISIBLE);
        const errorSpy = jest
            .spyOn(console, 'error')
            .mockImplementation(() => undefined);

        await handler({}, 'session-1', false);
        expect(mockEmbeddedMpvService.setFrameVisible).toHaveBeenCalledWith(
            'session-1',
            false
        );

        mockEmbeddedMpvService.setFrameVisible.mockClear();
        await expect(handler({}, 'session-1', 'no')).rejects.toThrow(
            'Invalid embedded MPV frame visibility request.'
        );
        expect(mockEmbeddedMpvService.setFrameVisible).not.toHaveBeenCalled();
        errorSpy.mockRestore();
    });

    it('creates a session with the options read from the settings mirror', async () => {
        const session = { id: 'session-1', status: 'idle' };
        mockEmbeddedMpvService.createSession.mockReturnValue(session);
        const bounds = { x: 0, y: 0, width: 640, height: 360 };

        const handler = getIpcMainHandler(EMBEDDED_MPV_CREATE_SESSION);

        await expect(handler({}, bounds, 'Title', 0.5)).resolves.toEqual(
            session
        );
        expect(mockEmbeddedMpvService.createSession).toHaveBeenCalledWith(
            bounds,
            'Title',
            0.5,
            mockSessionOptions
        );
    });

    it.each([true, false, 'true'])(
        'only appends the startup subtitle override for boolean true (%p)',
        async (subtitlesOff) => {
            const bounds = { x: 0, y: 0, width: 640, height: 360 };
            const handler = getIpcMainHandler(EMBEDDED_MPV_CREATE_SESSION);

            await handler({}, bounds, 'Title', 0.5, subtitlesOff);

            expect(mockEmbeddedMpvService.createSession).toHaveBeenCalledWith(
                bounds,
                'Title',
                0.5,
                {
                    ...mockSessionOptions,
                    extraOptions:
                        subtitlesOff === true
                            ? [
                                  'network-timeout=10',
                                  'hwdec=no',
                                  'sid=auto',
                                  'sid=no',
                              ]
                            : ['network-timeout=10', 'hwdec=no', 'sid=auto'],
                }
            );
        }
    );

    it('appends the picture values after the user extra options', async () => {
        const bounds = { x: 0, y: 0, width: 640, height: 360 };
        const handler = getIpcMainHandler(EMBEDDED_MPV_CREATE_SESSION);

        await handler({}, bounds, 'Title', 0.5, false, {
            brightness: 12,
            contrast: 500,
        });

        expect(mockEmbeddedMpvService.createSession).toHaveBeenCalledWith(
            bounds,
            'Title',
            0.5,
            {
                ...mockSessionOptions,
                extraOptions: [
                    'network-timeout=10',
                    'hwdec=no',
                    'sid=auto',
                    'brightness=12',
                    'contrast=100',
                    'saturation=0',
                    'gamma=0',
                    'hue=0',
                ],
            }
        );
    });

    it('forwards picture adjustments to the native service', async () => {
        const handler = getIpcMainHandler(EMBEDDED_MPV_SET_PICTURE_ADJUSTMENTS);
        const values = { brightness: 5 };

        await handler({}, 'session-1', values);

        expect(
            mockEmbeddedMpvService.setPictureAdjustments
        ).toHaveBeenCalledWith('session-1', values);
    });

    it('forwards arguments to the native service and returns its result', async () => {
        const session = { id: 'session-1', status: 'paused' };
        mockEmbeddedMpvService.setPaused.mockReturnValue(session);

        const handler = getIpcMainHandler(EMBEDDED_MPV_SET_PAUSED);

        await expect(handler({}, 'session-1', true)).resolves.toEqual(session);
        expect(mockEmbeddedMpvService.setPaused).toHaveBeenCalledWith(
            'session-1',
            true
        );
    });

    it('logs in the main process and rethrows when the native service throws', async () => {
        const consoleErrorSpy = jest
            .spyOn(console, 'error')
            .mockImplementation();

        try {
            mockEmbeddedMpvService.getSupport.mockImplementation(() => {
                throw new Error('addon failed to load');
            });

            const handler = getIpcMainHandler(EMBEDDED_MPV_SUPPORT);

            await expect(handler({})).rejects.toThrow('addon failed to load');
            expect(consoleErrorSpy).toHaveBeenCalledWith(
                '[Embedded MPV]',
                expect.stringContaining(EMBEDDED_MPV_SUPPORT),
                expect.objectContaining({ message: 'addon failed to load' })
            );
        } finally {
            consoleErrorSpy.mockRestore();
        }
    });
});
