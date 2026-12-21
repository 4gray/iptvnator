import { TestBed } from '@angular/core/testing';
import {
    EmbeddedMpvEngine,
    EmbeddedMpvSession,
    ResolvedPortalPlayback,
} from '@iptvnator/shared/interfaces';
import { TranslateModule } from '@ngx-translate/core';
import { MINI_PLAYER_HOST } from '../mini-player/mini-player-source';
import { EmbeddedMpvSessionController } from './embedded-mpv-session-controller';
import { EmbeddedMpvSessionHandover } from './embedded-mpv-session-handover';

describe('EmbeddedMpvSessionController (session hand-over)', () => {
    let electron: {
        platform: string;
        getEmbeddedMpvSupport: jest.Mock;
        prepareEmbeddedMpv: jest.Mock;
        createEmbeddedMpvSession: jest.Mock;
        loadEmbeddedMpvPlayback: jest.Mock;
        attachEmbeddedMpvFrameView: jest.Mock;
        detachEmbeddedMpvFrameView: jest.Mock;
        disposeEmbeddedMpvSession: jest.Mock;
        setEmbeddedMpvBounds: jest.Mock;
        setEmbeddedMpvVolume: jest.Mock;
        onEmbeddedMpvSessionUpdate: jest.Mock;
    };

    const setBridge = (value: unknown) =>
        Object.defineProperty(window, 'electron', {
            configurable: true,
            value,
        });

    beforeEach(() => {
        // See `waitFor`: the startup chain is drained on a virtual clock so a
        // loaded machine cannot change the outcome.
        jest.useFakeTimers();
        electron = {
            platform: 'darwin',
            getEmbeddedMpvSupport: jest
                .fn()
                .mockResolvedValue(createSupport('frame-copy')),
            prepareEmbeddedMpv: jest
                .fn()
                .mockResolvedValue(createSupport('frame-copy')),
            createEmbeddedMpvSession: jest
                .fn()
                .mockResolvedValue(createSession({ id: 'mpv-1' })),
            loadEmbeddedMpvPlayback: jest.fn().mockResolvedValue(undefined),
            attachEmbeddedMpvFrameView: jest.fn().mockResolvedValue(true),
            detachEmbeddedMpvFrameView: jest.fn(),
            disposeEmbeddedMpvSession: jest.fn().mockResolvedValue(undefined),
            setEmbeddedMpvBounds: jest.fn().mockResolvedValue(undefined),
            setEmbeddedMpvVolume: jest.fn().mockResolvedValue(undefined),
            onEmbeddedMpvSessionUpdate: jest.fn(() => jest.fn()),
        };
        setBridge(electron);
        Object.defineProperty(globalThis, 'ResizeObserver', {
            configurable: true,
            value: class MockResizeObserver {
                observe = jest.fn();
                disconnect = jest.fn();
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
        jest.useRealTimers();
        jest.restoreAllMocks();
    });

    async function start(miniPlayer = false) {
        if (miniPlayer)
            TestBed.overrideProvider(MINI_PLAYER_HOST, { useValue: true });
        const controller = TestBed.inject(EmbeddedMpvSessionController);
        const handover = TestBed.inject(EmbeddedMpvSessionHandover);
        await waitFor(
            () => controller.isFrameCopyEngine(),
            'frame-copy support probe to resolve'
        );
        const host = createHost();
        host.innerHTML = '<canvas data-embedded-mpv-frame></canvas>';
        const begin = () =>
            controller.startSession(host, createPlayback(), 0.5);
        return { controller, handover, host, begin };
    }
    const attached = () =>
        electron.attachEmbeddedMpvFrameView.mock.calls.length > 0;

    it('ends its session on teardown when nobody is taking over', async () => {
        const { begin } = await start();
        const teardown = begin();
        await waitFor(attached, 'frame view attachment');

        teardown();

        expect(electron.disposeEmbeddedMpvSession).toHaveBeenCalledWith(
            'mpv-1'
        );
    });

    it('leaves a playing session running when the mini player may take it', async () => {
        const { begin, handover } = await start();
        const teardown = begin();
        await waitFor(attached, 'frame view attachment');
        handover.expectTakeover(true);

        teardown();

        // The picture is let go of; the stream is not.
        expect(electron.detachEmbeddedMpvFrameView).toHaveBeenCalledWith(
            'mpv-1'
        );
        expect(electron.disposeEmbeddedMpvSession).not.toHaveBeenCalled();
        expect(handover.claim(createPlayback().streamUrl)?.id).toBe('mpv-1');
    });

    it('ends a recording session even then', async () => {
        electron.createEmbeddedMpvSession.mockResolvedValueOnce(
            createSession({ id: 'mpv-1', recording: { active: true } })
        );
        const { begin, handover } = await start();
        const teardown = begin();
        await waitFor(attached, 'frame view attachment');
        handover.expectTakeover(true);

        teardown();

        expect(electron.disposeEmbeddedMpvSession).toHaveBeenCalledWith(
            'mpv-1'
        );
    });

    it('leaves a paused session running for the takeover too', async () => {
        electron.createEmbeddedMpvSession.mockResolvedValueOnce(
            createSession({ id: 'mpv-1', status: 'paused' })
        );
        const { begin, handover } = await start();
        const teardown = begin();
        await waitFor(attached, 'frame view attachment');
        handover.expectTakeover(true);

        teardown();

        expect(electron.disposeEmbeddedMpvSession).not.toHaveBeenCalled();
        expect(handover.claim(createPlayback().streamUrl)?.id).toBe('mpv-1');
    });

    it('takes a running session over instead of opening the stream again', async () => {
        const { begin, handover, controller, host } = await start();
        handover.park(
            createPlayback().streamUrl,
            createSession({ id: 'mpv-7', positionSeconds: 95 })
        );

        begin();
        await waitFor(attached, 'frame view attachment');
        await flush();

        expect(electron.createEmbeddedMpvSession).not.toHaveBeenCalled();
        expect(electron.loadEmbeddedMpvPlayback).not.toHaveBeenCalled();
        expect(controller.sessionId()).toBe('mpv-7');
        expect(controller.session()?.positionSeconds).toBe(95);
        // Multiview may have silenced it: the adopting player's level wins.
        expect(electron.setEmbeddedMpvVolume).toHaveBeenCalledWith(
            'mpv-7',
            controller.session()?.volume
        );
        expect(
            host.querySelector('canvas')?.getAttribute('data-session-id')
        ).toBe('mpv-7');
        expect(electron.attachEmbeddedMpvFrameView).toHaveBeenCalledWith(
            'mpv-7'
        );
        expect(electron.setEmbeddedMpvBounds).toHaveBeenCalledWith(
            'mpv-7',
            expect.anything()
        );
    });

    it('waits for the frame canvas, which the view shows after the session starts', async () => {
        const { begin, handover, host } = await start();
        host.innerHTML = '';
        handover.park(
            createPlayback().streamUrl,
            createSession({ id: 'mpv-7' })
        );

        begin();
        host.innerHTML = '<canvas data-embedded-mpv-frame></canvas>';
        await waitFor(attached, 'frame view attachment');

        expect(
            host.querySelector('canvas')?.getAttribute('data-session-id')
        ).toBe('mpv-7');
    });

    it('in the mini player, ends the session when the window is closed', async () => {
        const { begin, handover } = await start(true);
        const teardown = begin();
        await waitFor(attached, 'frame view attachment');
        // A navigation alone is not a reason to keep the window's stream.
        handover.expectTakeover(true);

        teardown();

        expect(electron.disposeEmbeddedMpvSession).toHaveBeenCalledWith(
            'mpv-1'
        );
    });

    it('in the mini player, leaves the session to the page that opens its stream', async () => {
        const { begin, handover } = await start(true);
        const teardown = begin();
        await waitFor(attached, 'frame view attachment');
        handover.keepHeldFor(createPlayback().streamUrl);

        teardown();

        expect(electron.disposeEmbeddedMpvSession).not.toHaveBeenCalled();
        expect(handover.claim(createPlayback().streamUrl)?.id).toBe('mpv-1');
    });

    it('in the mini player, lets a page take the session before the window is gone', async () => {
        const { begin, handover, host } = await start(true);
        const teardown = begin();
        await waitFor(attached, 'frame view attachment');

        expect(handover.claim(createPlayback().streamUrl)?.id).toBe('mpv-1');
        expect(
            host.querySelector('canvas')?.hasAttribute('data-session-id')
        ).toBe(false);
        expect(electron.detachEmbeddedMpvFrameView).toHaveBeenCalledWith(
            'mpv-1'
        );

        electron.detachEmbeddedMpvFrameView.mockClear();
        teardown();

        // The page owns it now: the window neither detaches nor ends it.
        expect(electron.detachEmbeddedMpvFrameView).not.toHaveBeenCalled();
        expect(electron.disposeEmbeddedMpvSession).not.toHaveBeenCalled();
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
    await jest.advanceTimersByTimeAsync(1);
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
