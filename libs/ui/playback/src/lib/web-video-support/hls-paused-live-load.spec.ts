import Hls from 'hls.js';
import {
    HLS_PAUSED_LIVE_STOP_LOAD_KILL_SWITCH_KEY,
    stopHlsLoadWhileLivePaused,
} from './hls-paused-live-load';

const DELAY = 30_000;

function setup(
    options: {
        live?: boolean;
        killSwitch?: string;
        noPlaylist?: boolean;
        startPaused?: boolean;
    } = {}
) {
    const handlers = new Map<string, () => void>();
    const hls = {
        latestLevelDetails: options.noPlaylist
            ? null
            : ({ live: options.live ?? true } as { live: boolean } | null),
        on: vi.fn((event: string, handler: () => void) => {
            handlers.set(event, handler);
        }),
        stopLoad: vi.fn(),
        startLoad: vi.fn(),
    };
    const video = document.createElement('video');
    let paused = options.startPaused ?? false;
    Object.defineProperty(video, 'paused', { get: () => paused });
    const storage = { getItem: vi.fn(() => options.killSwitch ?? null) };
    stopHlsLoadWhileLivePaused(
        hls as unknown as Parameters<typeof stopHlsLoadWhileLivePaused>[0],
        video,
        DELAY,
        storage
    );
    const pause = () => {
        paused = true;
        video.dispatchEvent(new Event('pause'));
    };
    const play = () => {
        paused = false;
        video.dispatchEvent(new Event('play'));
    };
    return { hls, video, handlers, pause, play };
}

describe('stopHlsLoadWhileLivePaused', () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    it('keeps loading through a short live pause', () => {
        const { hls, pause, play } = setup();
        pause();
        vi.advanceTimersByTime(DELAY - 1);
        play();
        vi.advanceTimersByTime(DELAY);

        expect(hls.stopLoad).not.toHaveBeenCalled();
        expect(hls.startLoad).not.toHaveBeenCalled();
    });

    it('stops loading after a long live pause and restarts from the paused position', () => {
        const { hls, video, pause, play } = setup();
        video.currentTime = 12;
        pause();
        vi.advanceTimersByTime(DELAY);
        expect(hls.stopLoad).toHaveBeenCalledTimes(1);

        play();
        expect(hls.startLoad).toHaveBeenCalledWith(12);
        play();
        expect(hls.startLoad).toHaveBeenCalledTimes(1);
    });

    it('restarts loading when the user seeks during a stopped pause', () => {
        const { hls, video, pause } = setup();
        pause();
        vi.advanceTimersByTime(DELAY);
        video.dispatchEvent(new Event('seeking'));

        expect(hls.startLoad).toHaveBeenCalledTimes(1);
        vi.advanceTimersByTime(DELAY);
        expect(hls.stopLoad).toHaveBeenCalledTimes(2);
    });

    it('keeps counting when the user seeks early in a pause', () => {
        const { hls, video, pause } = setup();
        pause();
        vi.advanceTimersByTime(DELAY / 2);
        video.dispatchEvent(new Event('seeking'));
        vi.advanceTimersByTime(DELAY);

        expect(hls.startLoad).not.toHaveBeenCalled();
        expect(hls.stopLoad).toHaveBeenCalledTimes(1);
    });

    it('stops a pause that began before the first live playlist', () => {
        const { hls, pause } = setup({ noPlaylist: true });
        pause();
        hls.latestLevelDetails = { live: true };
        vi.advanceTimersByTime(DELAY);

        expect(hls.stopLoad).toHaveBeenCalledTimes(1);
    });

    it('stops a video that stays paused from attach without a pause event', () => {
        const { hls } = setup({ startPaused: true });
        vi.advanceTimersByTime(DELAY);

        expect(hls.stopLoad).toHaveBeenCalledTimes(1);
    });

    it('keeps checking while the first playlist is late', () => {
        const { hls } = setup({ startPaused: true, noPlaylist: true });
        vi.advanceTimersByTime(DELAY * 2);
        expect(hls.stopLoad).not.toHaveBeenCalled();

        hls.latestLevelDetails = { live: true };
        vi.advanceTimersByTime(DELAY);
        expect(hls.stopLoad).toHaveBeenCalledTimes(1);
    });

    it('does not stop when autoplay starts right after attach', () => {
        const { hls, play } = setup({ startPaused: true });
        play();
        vi.advanceTimersByTime(DELAY);

        expect(hls.stopLoad).not.toHaveBeenCalled();
    });

    it('leaves video on demand and the kill switch alone', () => {
        for (const options of [{ live: false }, { killSwitch: 'off' }]) {
            const { hls, pause } = setup(options);
            pause();
            vi.advanceTimersByTime(DELAY);
            expect(hls.stopLoad).not.toHaveBeenCalled();
        }
        expect(HLS_PAUSED_LIVE_STOP_LOAD_KILL_SWITCH_KEY).toBe(
            'iptvnator.hlsPausedLiveStopLoad'
        );
    });

    it('releases its listeners when hls.js detaches or is destroyed', () => {
        for (const event of [
            Hls.Events.MEDIA_DETACHING,
            Hls.Events.DESTROYING,
        ]) {
            const { hls, handlers, pause } = setup();
            pause();
            handlers.get(event)?.();
            vi.advanceTimersByTime(DELAY);
            pause();
            vi.advanceTimersByTime(DELAY);
            expect(hls.stopLoad).not.toHaveBeenCalled();
        }
    });
});
