import { signal } from '@angular/core';
import { WebVideoControlsAdapter } from './web-video-controls.adapter';
import {
    createEmptyControlsState,
    DEFAULT_PLAYER_CAPABILITIES,
} from './player-controls-defaults';
import type { SeriesPlaybackNavigation } from '../portal-inline-player/series-playback-navigation';

/** jsdom `<video>` with overridable readonly media props (command-path spec). */
function createVideo(
    overrides: Partial<{
        duration: number;
        readyState: number;
        networkState: number;
        paused: boolean;
        ended: boolean;
        error: MediaError | null;
        seekableLength: number;
        muted: boolean;
        volume: number;
        currentTime: number;
        playbackRate: number;
        playRejects: boolean;
    }> = {}
): HTMLVideoElement {
    const video = document.createElement('video');
    const define = (prop: string, value: unknown) =>
        Object.defineProperty(video, prop, {
            configurable: true,
            writable: true,
            value,
        });
    define('duration', overrides.duration ?? NaN);
    define('readyState', overrides.readyState ?? 4);
    define('networkState', overrides.networkState ?? 1);
    define('paused', overrides.paused ?? false);
    define('ended', overrides.ended ?? false);
    define('error', overrides.error ?? null);
    define('seekable', { length: overrides.seekableLength ?? 0 });
    define('muted', overrides.muted ?? false);
    define('volume', overrides.volume ?? 1);
    define('currentTime', overrides.currentTime ?? 0);
    define('playbackRate', overrides.playbackRate ?? 1);
    define(
        'play',
        overrides.playRejects
            ? jest.fn().mockRejectedValue(new Error('blocked'))
            : jest.fn().mockResolvedValue(undefined)
    );
    define('pause', jest.fn());
    return video;
}

describe('WebVideoControlsAdapter (commands & edge branches)', () => {
    let adapter: WebVideoControlsAdapter;

    beforeEach(() => {
        adapter = new WebVideoControlsAdapter();
    });

    afterEach(() => adapter.detach());

    it('pauses a playing video and resumes an ended one', () => {
        const playing = createVideo({ paused: false });
        adapter.attach(playing);
        adapter.commands.togglePlay();
        expect(playing.pause).toHaveBeenCalled();

        const ended = createVideo({ paused: false, ended: true });
        const endedAdapter = new WebVideoControlsAdapter();
        endedAdapter.attach(ended);
        endedAdapter.commands.togglePlay();
        expect(ended.play).toHaveBeenCalled();
        endedAdapter.detach();
    });

    it('swallows play() rejections (autoplay policies)', async () => {
        const video = createVideo({ paused: true, playRejects: true });
        adapter.attach(video);
        expect(() => adapter.commands.togglePlay()).not.toThrow();
        await Promise.resolve();
        expect(video.play).toHaveBeenCalled();
    });

    it('ignores every command while no video is attached', () => {
        expect(() => {
            adapter.commands.togglePlay();
            adapter.commands.seekTo(10);
            adapter.commands.seekBy(5);
            adapter.commands.setVolume(0.5);
            adapter.commands.setPlaybackSpeed(2);
            adapter.commands.setAudioTrack(1);
            adapter.commands.setSubtitleTrack(-1);
            adapter.commands.setAspectRatio('16:9');
            adapter.commands.toggleRecording();
        }).not.toThrow();
    });

    it('reports no capabilities before a video is attached', () => {
        expect(adapter.capabilities()).toEqual(DEFAULT_PLAYER_CAPABILITIES);
    });

    it('disables seek capability for an infinite-duration live stream', () => {
        adapter.attach(createVideo({ duration: Infinity }));

        expect(adapter.state().isLive).toBe(true);
        expect(adapter.capabilities().seek).toBe(false);
    });

    it('disables seek capability for an explicitly classified live stream', () => {
        adapter.attach(createVideo({ duration: 120, seekableLength: 1 }), {
            isLive: () => true,
        });

        expect(adapter.state().isLive).toBe(true);
        expect(adapter.capabilities().seek).toBe(false);
    });

    it('keeps seek capability for VOD while seekable ranges warm up', () => {
        adapter.attach(createVideo({ duration: 120, seekableLength: 0 }), {
            isLive: () => false,
        });

        expect(adapter.state().isLive).toBe(false);
        expect(adapter.state().canSeek).toBe(false);
        expect(adapter.capabilities().seek).toBe(true);
    });

    it('ignores track selection when the engine exposes no accessors', () => {
        adapter.attach(createVideo());
        expect(() => {
            adapter.commands.setAudioTrack(1);
            adapter.commands.setSubtitleTrack(0);
        }).not.toThrow();
    });

    it('rejects non-finite or non-positive playback speeds', () => {
        const video = createVideo({ playbackRate: 1 });
        adapter.attach(video);

        adapter.commands.setPlaybackSpeed(NaN);
        adapter.commands.setPlaybackSpeed(Infinity);
        adapter.commands.setPlaybackSpeed(0);
        adapter.commands.setPlaybackSpeed(-1);
        expect(video.playbackRate).toBe(1);

        adapter.commands.setPlaybackSpeed(1.25);
        expect(video.playbackRate).toBe(1.25);
    });

    it('rejects non-finite seek and volume values', () => {
        const video = createVideo({
            duration: 100,
            currentTime: 20,
            volume: 0.5,
        });
        const getDuration = jest.fn(() => 100);
        adapter.attach(video, { getDuration });
        getDuration.mockClear();

        adapter.commands.seekTo(NaN);
        adapter.commands.seekTo(Infinity);
        adapter.commands.seekBy(NaN);
        adapter.commands.setVolume(NaN);
        adapter.commands.setVolume(Infinity);

        expect(video.currentTime).toBe(20);
        expect(video.volume).toBe(0.5);
        expect(getDuration).not.toHaveBeenCalled();
    });

    it('swallows native media setter exceptions', () => {
        const seekVideo = createVideo({ duration: 100, currentTime: 20 });
        Object.defineProperty(seekVideo, 'currentTime', {
            configurable: true,
            get: () => 20,
            set: () => {
                throw new Error('seek blocked');
            },
        });
        adapter.attach(seekVideo);
        expect(() => adapter.commands.seekTo(30)).not.toThrow();

        const volumeVideo = createVideo({ volume: 0.5 });
        Object.defineProperty(volumeVideo, 'volume', {
            configurable: true,
            get: () => 0.5,
            set: () => {
                throw new Error('volume blocked');
            },
        });
        const volumeAdapter = new WebVideoControlsAdapter();
        volumeAdapter.attach(volumeVideo);
        expect(() => volumeAdapter.commands.setVolume(0.25)).not.toThrow();
        volumeAdapter.detach();

        const speedVideo = createVideo({ playbackRate: 1 });
        Object.defineProperty(speedVideo, 'playbackRate', {
            configurable: true,
            get: () => 1,
            set: () => {
                throw new Error('speed blocked');
            },
        });
        const speedAdapter = new WebVideoControlsAdapter();
        speedAdapter.attach(speedVideo);
        expect(() => speedAdapter.commands.setPlaybackSpeed(1.5)).not.toThrow();
        speedAdapter.detach();
    });

    it('does not clamp seekTo when the duration is not finite', () => {
        const video = createVideo({ duration: Infinity });
        adapter.attach(video);
        adapter.commands.seekTo(1234);
        expect(video.currentTime).toBe(1234);
    });

    it('clamps setVolume into [0, 1] and mutes only at zero', () => {
        const video = createVideo();
        adapter.attach(video);

        adapter.commands.setVolume(1.5);
        expect(video.volume).toBe(1);
        expect(video.muted).toBe(false);

        adapter.commands.setVolume(-0.5);
        expect(video.volume).toBe(0);
        expect(video.muted).toBe(true);
    });

    it('detach is idempotent and re-attach rebinds listeners once', () => {
        const first = createVideo();
        const removeSpy = jest.spyOn(first, 'removeEventListener');
        adapter.attach(first);
        adapter.detach();
        adapter.detach();
        const callsAfterDoubleDetach = removeSpy.mock.calls.length;
        adapter.detach();
        expect(removeSpy.mock.calls.length).toBe(callsAfterDoubleDetach);

        // Attaching a new element detaches the previous one.
        const second = createVideo();
        adapter.attach(first);
        adapter.attach(second);
        expect(
            removeSpy.mock.calls.filter(([event]) => event === 'play').length
        ).toBeGreaterThanOrEqual(2);
    });

    it('restores the canonical empty state and preserves series context', () => {
        const seriesNavigation = signal<SeriesPlaybackNavigation | null>({
            canPrevious: true,
            canNext: false,
            autoplayEnabled: true,
        });
        adapter.setContext({ seriesNavigation });
        expect(adapter.state()).toEqual(createEmptyControlsState());

        adapter.attach(createVideo({ duration: 120, volume: 0.4 }), {
            isLive: () => false,
        });
        expect(adapter.state().status).toBe('playing');
        expect(adapter.capabilities().seek).toBe(true);
        expect(adapter.capabilities().seriesNavigation).toBe(true);

        adapter.detach();

        expect(adapter.state()).toEqual(createEmptyControlsState());
        expect(adapter.capabilities()).toEqual(DEFAULT_PLAYER_CAPABILITIES);

        adapter.attach(createVideo({ duration: 120 }), {
            isLive: () => false,
        });
        expect(adapter.capabilities().seriesNavigation).toBe(true);
    });

    it('clears engine callbacks on detach', () => {
        const setAudioTrack = jest.fn();
        adapter.attach(createVideo(), { setAudioTrack });
        adapter.detach();

        adapter.commands.setAudioTrack(1);

        expect(setAudioTrack).not.toHaveBeenCalled();
    });

    it('treats a throwing seekable getter as not seekable', () => {
        const video = createVideo({ duration: 100 });
        Object.defineProperty(video, 'seekable', {
            configurable: true,
            get() {
                throw new Error('not supported');
            },
        });
        adapter.attach(video, { isLive: () => false });
        expect(adapter.state().canSeek).toBe(false);
    });

    it('keeps paused warmup playable but maps playing warmup to loading', () => {
        const pausedWarmup = createVideo({ paused: true, readyState: 1 });
        adapter.attach(pausedWarmup);
        expect(adapter.state().status).toBe('paused');

        const playingWarmup = createVideo({ paused: false, readyState: 2 });
        const other = new WebVideoControlsAdapter();
        other.attach(playingWarmup);
        expect(other.state().status).toBe('loading');
        other.detach();
    });

    it('falls back to finite element duration for liveness when isLive is omitted', () => {
        adapter.attach(createVideo({ duration: 42, seekableLength: 1 }));
        expect(adapter.state().isLive).toBe(false);
        expect(adapter.state().durationSeconds).toBe(42);
    });

    it('preserves the options receiver when reading corrected duration', () => {
        const options = {
            correctedDuration: 84,
            getDuration() {
                return this.correctedDuration;
            },
        };

        adapter.attach(
            createVideo({ duration: Infinity, seekableLength: 1 }),
            options
        );

        expect(adapter.state().durationSeconds).toBe(84);
        expect(adapter.state().isLive).toBe(false);
    });

    it('preserves the options receiver when reading live classification', () => {
        const options = {
            live: true,
            isLive() {
                return this.live;
            },
        };

        adapter.attach(
            createVideo({ duration: 84, seekableLength: 1 }),
            options
        );

        expect(adapter.state().isLive).toBe(true);
        expect(adapter.capabilities().seek).toBe(false);
    });

    it('normalizes a zero duration to null', () => {
        adapter.attach(createVideo({ duration: 0 }), { isLive: () => false });
        expect(adapter.state().durationSeconds).toBeNull();
        expect(adapter.state().canSeek).toBe(false);
    });

    it('reads and seeks on an engine-owned timeline when there is one', () => {
        const video = createVideo({ currentTime: 3, seekableLength: 0 });
        let timelineActive = true;
        const timeline = {
            position: jest.fn(() => 1803),
            duration: jest.fn(() => 3600),
            seekTo: jest.fn(),
        };
        adapter.attach(video, {
            isLive: () => false,
            getDuration: () => 180,
            getTimeline: () => (timelineActive ? timeline : null),
        });

        const state = adapter.state();
        expect(state.positionSeconds).toBe(1803);
        expect(state.durationSeconds).toBe(3600);
        // The element has no seekable range; the timeline seeks anywhere.
        expect(state.canSeek).toBe(true);

        adapter.commands.seekTo(5000);
        expect(timeline.seekTo).toHaveBeenLastCalledWith(3600);
        adapter.commands.seekBy(-10);
        expect(timeline.seekTo).toHaveBeenLastCalledWith(1793);
        adapter.commands.seekTo(Number.NaN);
        expect(timeline.seekTo).toHaveBeenCalledTimes(2);
        expect(video.currentTime).toBe(3);

        timelineActive = false;
        adapter.refresh();
        expect(adapter.state().positionSeconds).toBe(3);
        expect(adapter.state().durationSeconds).toBe(180);
        expect(adapter.state().canSeek).toBe(false);
    });
});
