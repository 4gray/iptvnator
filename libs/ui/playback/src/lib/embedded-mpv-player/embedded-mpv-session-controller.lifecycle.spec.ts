import type { Mock } from 'vitest';
import { TestBed } from '@angular/core/testing';
import {
    EMBEDDED_MPV_SUPPORT_RECHECK_MS,
    EmbeddedMpvEngine,
    EmbeddedMpvSession,
    ResolvedPortalPlayback,
} from '@iptvnator/shared/interfaces';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { EmbeddedMpvSessionController } from './embedded-mpv-session-controller';

describe('EmbeddedMpvSessionController (lifecycle & support edges)', () => {
    let electron: {
        platform: string;
        getEmbeddedMpvSupport: Mock;
        prepareEmbeddedMpv: Mock;
        createEmbeddedMpvSession: Mock;
        loadEmbeddedMpvPlayback: Mock;
        attachEmbeddedMpvFrameView: Mock;
        detachEmbeddedMpvFrameView: Mock;
        disposeEmbeddedMpvSession: Mock;
        setEmbeddedMpvBounds: Mock;
        onEmbeddedMpvSessionUpdate: Mock;
    };

    const setBridge = (value: unknown) =>
        Object.defineProperty(window, 'electron', {
            configurable: true,
            value,
        });

    beforeEach(() => {
        // See `waitFor`: the startup chain is drained on a virtual clock so a
        // loaded machine cannot change the outcome.
        vi.useFakeTimers();
        electron = {
            platform: 'darwin',
            getEmbeddedMpvSupport: vi
                .fn()
                .mockResolvedValue({ supported: true, platform: 'darwin' }),
            prepareEmbeddedMpv: vi
                .fn()
                .mockResolvedValue({ supported: true, platform: 'darwin' }),
            createEmbeddedMpvSession: vi
                .fn()
                .mockResolvedValue(createSession({ id: 'mpv-1' })),
            loadEmbeddedMpvPlayback: vi.fn().mockResolvedValue(undefined),
            attachEmbeddedMpvFrameView: vi.fn().mockResolvedValue(true),
            detachEmbeddedMpvFrameView: vi.fn(),
            disposeEmbeddedMpvSession: vi.fn().mockResolvedValue(undefined),
            setEmbeddedMpvBounds: vi.fn().mockResolvedValue(undefined),
            onEmbeddedMpvSessionUpdate: vi.fn(() => vi.fn()),
        };
        setBridge(electron);
        Object.defineProperty(globalThis, 'ResizeObserver', {
            configurable: true,
            value: class MockResizeObserver {
                observe = vi.fn();
                disconnect = vi.fn();
            },
        });
        Object.defineProperty(window, 'requestAnimationFrame', {
            configurable: true,
            value: (callback: FrameRequestCallback) =>
                window.setTimeout(() => callback(0), 0),
        });
        Object.defineProperty(window, 'cancelAnimationFrame', {
            configurable: true,
            value: (handle: number) => window.clearTimeout(handle),
        });

        TestBed.configureTestingModule({
            imports: [TranslateModule.forRoot()],
            providers: [EmbeddedMpvSessionController],
        });
    });

    afterEach(() => {
        TestBed.resetTestingModule();
        delete (window as unknown as { electron?: unknown }).electron;
        vi.useRealTimers();
        vi.restoreAllMocks();
    });

    it('reports unsupported outside the Electron desktop build', () => {
        setBridge(undefined);
        const controller = TestBed.inject(EmbeddedMpvSessionController);

        // No English reason: the player falls back to its translated text.
        expect(controller.support()).toEqual({
            supported: false,
            platform: 'unknown',
        });
    });

    it('maps a support-probe failure onto an unsupported result', async () => {
        electron.getEmbeddedMpvSupport.mockRejectedValueOnce(
            new Error('addon load failed')
        );
        const controller = TestBed.inject(EmbeddedMpvSessionController);

        await waitFor(
            () => controller.support() !== null,
            'support fallback to be set'
        );
        expect(controller.support()).toEqual({
            supported: false,
            platform: 'darwin',
            reason: 'addon load failed',
        });
    });

    describe('an inconclusive support answer', () => {
        // A slow login shell: mpv was looked up before its PATH arrived.
        const inconclusive = {
            supported: false,
            platform: 'linux',
            reason: 'mpv executable missing',
            inconclusive: true,
        };

        it('is asked for again, so a mounted player recovers by itself', async () => {
            const settled = createSupport('native');
            electron.getEmbeddedMpvSupport
                .mockResolvedValueOnce(inconclusive)
                .mockResolvedValue(settled);
            const controller = TestBed.inject(EmbeddedMpvSessionController);

            await waitFor(
                () => controller.support() !== null,
                'the first support answer'
            );
            expect(controller.support()).toBe(inconclusive);

            await vi.advanceTimersByTimeAsync(EMBEDDED_MPV_SUPPORT_RECHECK_MS);
            expect(controller.support()).toBe(settled);
            expect(electron.getEmbeddedMpvSupport).toHaveBeenCalledTimes(2);

            // A final answer is kept.
            await vi.advanceTimersByTimeAsync(
                EMBEDDED_MPV_SUPPORT_RECHECK_MS * 3
            );
            expect(electron.getEmbeddedMpvSupport).toHaveBeenCalledTimes(2);
        });

        it('is no longer asked for once the player is gone', async () => {
            electron.getEmbeddedMpvSupport.mockResolvedValue(inconclusive);
            const controller = TestBed.inject(EmbeddedMpvSessionController);
            await waitFor(
                () => controller.support() !== null,
                'the first support answer'
            );

            TestBed.resetTestingModule();
            await vi.advanceTimersByTimeAsync(
                EMBEDDED_MPV_SUPPORT_RECHECK_MS * 3
            );

            expect(electron.getEmbeddedMpvSupport).toHaveBeenCalledTimes(1);
        });
    });

    it('preserves the constructor support probe after preparing a session', async () => {
        const probedSupport = createSupport('native');
        const preparedSupport = createSupport('frame-copy');
        electron.getEmbeddedMpvSupport.mockResolvedValueOnce(probedSupport);
        electron.prepareEmbeddedMpv.mockResolvedValueOnce(preparedSupport);
        const controller = TestBed.inject(EmbeddedMpvSessionController);

        await waitFor(
            () => controller.support() === probedSupport,
            'constructor support probe to resolve'
        );
        const teardown = controller.startSession(
            createHost(),
            createPlayback(),
            0.5
        );

        try {
            await waitFor(
                () => electron.loadEmbeddedMpvPlayback.mock.calls.length > 0,
                'playback load to start'
            );

            expect(controller.support()).toBe(probedSupport);
            expect(electron.createEmbeddedMpvSession).toHaveBeenCalled();
            expect(electron.loadEmbeddedMpvPlayback).toHaveBeenCalled();
        } finally {
            teardown();
        }
    });

    it('sets an error session when prepare reports unsupported', async () => {
        electron.prepareEmbeddedMpv.mockResolvedValueOnce({
            supported: false,
            platform: 'darwin',
            reason: 'libmpv not found',
        });
        const controller = TestBed.inject(EmbeddedMpvSessionController);

        controller.startSession(createHost(), createPlayback(), 0.5);
        await waitFor(
            () => controller.session()?.status === 'error',
            'error session to be set'
        );

        expect(controller.session()?.error).toBe('libmpv not found');
        expect(electron.createEmbeddedMpvSession).not.toHaveBeenCalled();
    });

    describe('its own failure messages', () => {
        beforeEach(() => {
            const translate = TestBed.inject(TranslateService);
            translate.setTranslation('de', {
                EMBEDDED_MPV: {
                    PLAYER: {
                        NOT_AVAILABLE: 'Eingebettetes MPV ist nicht verfügbar.',
                        FRAME_VIEW_FAILED:
                            'Die MPV-Videoansicht konnte nicht starten.',
                    },
                },
            });
            translate.use('de');
        });

        it('are translated when prepare reports unsupported without a reason', async () => {
            electron.prepareEmbeddedMpv.mockResolvedValueOnce({
                supported: false,
                platform: 'darwin',
            });
            const controller = TestBed.inject(EmbeddedMpvSessionController);

            controller.startSession(createHost(), createPlayback(), 0.5);
            await waitFor(
                () => controller.session()?.status === 'error',
                'error session to be set'
            );

            expect(controller.session()?.error).toBe(
                'Eingebettetes MPV ist nicht verfügbar.'
            );
        });

        it('preserves an HTTP refusal already reported before a failed frame attach', async () => {
            const support = createSupport('frame-copy');
            electron.getEmbeddedMpvSupport.mockResolvedValueOnce(support);
            electron.prepareEmbeddedMpv.mockResolvedValueOnce(support);
            const controller = TestBed.inject(EmbeddedMpvSessionController);
            await waitFor(
                () => controller.support() === support,
                'frame-copy support'
            );
            electron.attachEmbeddedMpvFrameView.mockImplementationOnce(
                async (id: string) => {
                    controller.session.set(
                        createSession({
                            id,
                            status: 'error',
                            error: 'HTTP 404',
                        })
                    );
                    return false;
                }
            );
            controller.startSession(createHost(), createPlayback(), 0.5);
            await waitFor(
                () => controller.session()?.id === 'embedded-mpv-error',
                'failed frame attach'
            );
            expect(controller.session()?.error).toBe('HTTP 404');
            expect(electron.disposeEmbeddedMpvSession).toHaveBeenCalledWith(
                'mpv-1'
            );
        });

        it('are translated when the frame view fails to attach', async () => {
            const frameCopySupport = createSupport('frame-copy');
            electron.getEmbeddedMpvSupport.mockResolvedValueOnce(
                frameCopySupport
            );
            electron.prepareEmbeddedMpv.mockResolvedValueOnce(frameCopySupport);
            electron.attachEmbeddedMpvFrameView.mockResolvedValueOnce(false);
            const controller = TestBed.inject(EmbeddedMpvSessionController);

            await waitFor(
                () => controller.support() === frameCopySupport,
                'frame-copy support probe to resolve'
            );
            controller.startSession(createHost(), createPlayback(), 0.5);
            await waitFor(
                () => controller.session()?.status === 'error',
                'error session to be set'
            );

            expect(controller.session()?.error).toBe(
                'Die MPV-Videoansicht konnte nicht starten.'
            );
        });
    });

    it('retry clears session state, stall flag, and bumps the retry token', () => {
        const controller = TestBed.inject(EmbeddedMpvSessionController);
        controller.sessionId.set('mpv-1');
        controller.session.set(createSession({ status: 'error' }));

        controller.retry();

        expect(controller.session()).toBeNull();
        expect(controller.sessionId()).toBeNull();
        expect(controller.stalled()).toBe(false);
        expect(controller.retryToken()).toBe(1);
    });

    it('flags a stalled session after 30s of loading and clears it on playback', async () => {
        const controller = TestBed.inject(EmbeddedMpvSessionController);

        controller.session.set(createSession({ status: 'loading' }));
        TestBed.tick();
        vi.advanceTimersByTime(30_000);
        expect(controller.stalled()).toBe(true);

        controller.session.set(createSession({ status: 'playing' }));
        TestBed.tick();
        expect(controller.stalled()).toBe(false);
    });

    it('disposes a session whose creation resolves only after teardown', async () => {
        let resolveCreate: ((session: EmbeddedMpvSession) => void) | undefined;
        electron.createEmbeddedMpvSession.mockImplementationOnce(
            () =>
                new Promise((resolve) => {
                    resolveCreate = resolve;
                })
        );
        const controller = TestBed.inject(EmbeddedMpvSessionController);

        const teardown = controller.startSession(
            createHost(),
            createPlayback(),
            0.5
        );
        await waitFor(
            () => resolveCreate !== undefined,
            'startup to reach createEmbeddedMpvSession'
        );
        teardown();

        resolveCreate?.(createSession({ id: 'mpv-late' }));
        await waitFor(
            () => electron.disposeEmbeddedMpvSession.mock.calls.length > 0,
            'late session to be disposed'
        );

        expect(electron.disposeEmbeddedMpvSession).toHaveBeenCalledWith(
            'mpv-late'
        );
        expect(controller.sessionId()).toBeNull();
        expect(electron.loadEmbeddedMpvPlayback).not.toHaveBeenCalled();
    });

    it('does not continue frame setup when teardown happens during playback load', async () => {
        const frameCopySupport = createSupport('frame-copy');
        let resolveLoad: (() => void) | undefined;
        electron.getEmbeddedMpvSupport.mockResolvedValueOnce(frameCopySupport);
        electron.prepareEmbeddedMpv.mockResolvedValueOnce(frameCopySupport);
        electron.loadEmbeddedMpvPlayback.mockImplementationOnce(
            () =>
                new Promise<void>((resolve) => {
                    resolveLoad = resolve;
                })
        );
        const controller = TestBed.inject(EmbeddedMpvSessionController);

        await waitFor(
            () => controller.support() === frameCopySupport,
            'frame-copy support probe to resolve'
        );
        const teardown = controller.startSession(
            createHost(),
            createPlayback(),
            0.5
        );
        await waitFor(
            () => electron.loadEmbeddedMpvPlayback.mock.calls.length > 0,
            'playback load to start'
        );

        teardown();
        resolveLoad?.();
        await flush();

        expect(electron.attachEmbeddedMpvFrameView).not.toHaveBeenCalled();
        expect(controller.session()).toBeNull();
        expect(controller.sessionId()).toBeNull();
        expect(electron.disposeEmbeddedMpvSession).toHaveBeenCalledWith(
            'mpv-1'
        );
        expect(electron.detachEmbeddedMpvFrameView).toHaveBeenCalled();
    });

    it('does not schedule bounds after teardown during frame view attachment', async () => {
        const frameCopySupport = createSupport('frame-copy');
        let resolveAttach: ((attached: boolean) => void) | undefined;
        electron.getEmbeddedMpvSupport.mockResolvedValueOnce(frameCopySupport);
        electron.prepareEmbeddedMpv.mockResolvedValueOnce(frameCopySupport);
        electron.attachEmbeddedMpvFrameView.mockImplementationOnce(
            () =>
                new Promise<boolean>((resolve) => {
                    resolveAttach = resolve;
                })
        );
        const controller = TestBed.inject(EmbeddedMpvSessionController);

        await waitFor(
            () => controller.support() === frameCopySupport,
            'frame-copy support probe to resolve'
        );
        const teardown = controller.startSession(
            createHost(),
            createPlayback(),
            0.5
        );
        await waitFor(
            () => electron.attachEmbeddedMpvFrameView.mock.calls.length > 0,
            'frame view attachment to start'
        );

        teardown();
        const requestAnimationFrame = vi.spyOn(window, 'requestAnimationFrame');
        resolveAttach?.(true);
        await flush();

        expect(requestAnimationFrame).not.toHaveBeenCalled();
        expect(controller.session()).toBeNull();
        expect(controller.sessionId()).toBeNull();
        expect(electron.disposeEmbeddedMpvSession).toHaveBeenCalledWith(
            'mpv-1'
        );
        expect(electron.detachEmbeddedMpvFrameView).toHaveBeenCalledTimes(1);
    });

    it('syncs bounds through a custom provider on triggerBoundsSync', async () => {
        const controller = TestBed.inject(EmbeddedMpvSessionController);
        controller.setBoundsProvider(() => ({
            x: 1,
            y: 2,
            width: 300,
            height: 200,
        }));

        controller.startSession(createHost(), createPlayback(), 0.5);
        await waitFor(
            () => controller.sessionId() === 'mpv-1',
            'session to start'
        );
        electron.setEmbeddedMpvBounds.mockClear();

        controller.triggerBoundsSync();
        await waitFor(
            () => electron.setEmbeddedMpvBounds.mock.calls.length > 0,
            'bounds sync to run'
        );

        expect(electron.setEmbeddedMpvBounds).toHaveBeenCalledWith('mpv-1', {
            x: 1,
            y: 2,
            width: 300,
            height: 200,
        });
    });
});

function createHost(): HTMLElement {
    return Object.assign(document.createElement('div'), {
        getBoundingClientRect: () => ({
            left: 10,
            top: 20,
            width: 640,
            height: 360,
        }),
    });
}

function createPlayback(): ResolvedPortalPlayback {
    return {
        streamUrl: 'https://example.com/movie.mp4',
        title: 'Example Movie',
    };
}

function createSupport(engine: EmbeddedMpvEngine) {
    return { supported: true, platform: 'darwin', engine };
}

function createSession(
    overrides: Partial<EmbeddedMpvSession> = {}
): EmbeddedMpvSession {
    return {
        id: 'mpv-1',
        title: 'Example Movie',
        streamUrl: 'https://example.com/movie.mp4',
        status: 'playing',
        positionSeconds: 10,
        durationSeconds: 120,
        volume: 0.7,
        audioTracks: [],
        selectedAudioTrackId: null,
        subtitleTracks: [],
        selectedSubtitleTrackId: null,
        playbackSpeed: 1,
        aspectOverride: 'no',
        recording: { active: false },
        startedAt: '2026-06-02T00:00:00.000Z',
        updatedAt: '2026-06-02T00:00:01.000Z',
        ...overrides,
    };
}

async function drainRound(): Promise<void> {
    await Promise.resolve();
    await vi.advanceTimersByTimeAsync(1);
}

/**
 * Settle the controller's async startup chain on the fake clock, bounded by
 * drain rounds rather than wall-clock time — under parallel Jest workers a
 * real-timer deadline expired before the chain settled and failed at random.
 *
 * One millisecond per round, never zero: `waitForStartupPaint` nests rAF
 * inside rAF, and a zero-delay timer scheduled from inside a timer callback is
 * clamped to the next millisecond, so a 0ms advance strands the inner hop.
 */
async function waitFor(
    condition: () => boolean,
    description: string
): Promise<void> {
    for (let round = 0; round < 100; round += 1) {
        if (condition()) {
            return;
        }
        await drainRound();
    }
    throw new Error(`Timed out waiting for ${description}`);
}

/** Settle everything pending where there is no condition to poll for. */
async function flush(): Promise<void> {
    for (let round = 0; round < 5; round += 1) {
        await drainRound();
    }
}
