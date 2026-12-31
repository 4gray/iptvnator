import { HtmlVideoElementSession } from './html-video-element-session';

describe('HtmlVideoElementSession', () => {
    it('keeps recovery available when native HLS fails before its first frame', () => {
        const video = document.createElement('video');
        const emitPlaybackStarted = vi.fn();
        const emitPlaybackIssue = vi.fn();
        const session = createSession(video, {
            getChannelUrl: () => 'https://example.test/live.htm',
            emitPlaybackStarted,
            emitPlaybackIssue,
        });
        Object.defineProperties(video, {
            videoWidth: { value: 160 },
            getVideoPlaybackQuality: { value: () => ({ totalVideoFrames: 0 }) },
            error: { value: { code: 3 } },
        });
        session.attach();
        video.dispatchEvent(new Event('playing'));
        video.dispatchEvent(new Event('error'));

        expect(emitPlaybackStarted).not.toHaveBeenCalled();
        expect(emitPlaybackIssue).toHaveBeenLastCalledWith(
            expect.objectContaining({ code: 'media-decode-error' })
        );
        session.destroy();
    });

    it('confirms delayed video once frames arrive without another playing event', () => {
        const video = document.createElement('video');
        const emitPlaybackStarted = vi.fn();
        let frames = 0;
        Object.defineProperties(video, {
            videoWidth: { value: 160 },
            getVideoPlaybackQuality: {
                value: () => ({ totalVideoFrames: frames }),
            },
        });
        const session = createSession(video, { emitPlaybackStarted });
        session.attach();
        video.dispatchEvent(new Event('playing'));
        video.dispatchEvent(new Event('timeupdate'));
        expect(emitPlaybackStarted).not.toHaveBeenCalled();
        frames = 2;
        video.dispatchEvent(new Event('timeupdate'));
        video.dispatchEvent(new Event('timeupdate'));
        expect(emitPlaybackStarted).toHaveBeenCalledTimes(1);
        session.destroy();
    });

    it('confirms a frame before reporting a later decode error', () => {
        const video = document.createElement('video');
        const events: string[] = [];
        const session = createSession(video, {
            emitPlaybackStarted: () => events.push('started'),
            emitPlaybackIssue: (issue) => {
                if (issue) events.push(issue.code);
            },
        });
        let frames = 0;
        Object.defineProperties(video, {
            videoWidth: { value: 160 },
            getVideoPlaybackQuality: {
                value: () => ({ totalVideoFrames: frames }),
            },
            error: { value: { code: 3 } },
        });
        session.attach();
        video.dispatchEvent(new Event('playing'));
        frames = 1;
        video.dispatchEvent(new Event('error'));
        expect(events).toEqual(['started', 'media-decode-error']);
        session.destroy();
    });

    it.each([
        ['audio only', 0, 'https://example.test/live', 0],
        ['MediaSource', 160, 'blob:synthetic', 0],
        ['moving clock', 160, 'https://example.test/live', 1],
    ] as const)(
        'reports playing immediately for %s',
        (_, videoWidth, currentSrc, currentTime) => {
            const video = document.createElement('video');
            const emitPlaybackStarted = vi.fn();
            const session = createSession(video, { emitPlaybackStarted });
            Object.defineProperties(video, {
                videoWidth: { value: videoWidth },
                currentSrc: { value: currentSrc },
                currentTime: { value: currentTime },
                getVideoPlaybackQuality: {
                    value: () => ({ totalVideoFrames: 0 }),
                },
            });
            session.attach();
            video.dispatchEvent(new Event('playing'));
            expect(emitPlaybackStarted).toHaveBeenCalledTimes(1);
            session.destroy();
        }
    );

    it('keeps the playing signal when the frame counter is unavailable', () => {
        const video = document.createElement('video');
        const emitPlaybackStarted = vi.fn();
        const session = createSession(video, { emitPlaybackStarted });
        Object.defineProperties(video, {
            videoWidth: { value: 160 },
            getVideoPlaybackQuality: {
                value: () => {
                    throw new Error('No frame statistics');
                },
            },
        });
        session.attach();
        video.dispatchEvent(new Event('playing'));
        expect(emitPlaybackStarted).toHaveBeenCalledTimes(1);
        session.destroy();
    });

    it('owns native video events and detaches them idempotently', () => {
        const video = document.createElement('video');
        const playbackIssues: unknown[] = [];
        const timeUpdates: Array<{
            currentTime: number;
            duration: number;
            playing?: boolean;
        }> = [];
        const playbackEnded = vi.fn();
        const removeEventListener = vi.spyOn(video, 'removeEventListener');
        const session = new HtmlVideoElementSession({
            video,
            getChannelUrl: () => 'https://example.test/video.ts',
            getStartTime: () => 12,
            emitPlaybackIssue: (issue) => playbackIssues.push(issue),
            emitTimeUpdate: (value) => timeUpdates.push(value),
            emitPlaybackEnded: playbackEnded,
        });
        Object.defineProperty(video, 'duration', {
            configurable: true,
            value: 90,
        });
        Object.defineProperty(video, 'error', {
            configurable: true,
            value: {
                code: 4,
                message: 'No compatible source was found',
            },
        });

        session.attach();
        session.attach();
        video.dispatchEvent(new Event('loadedmetadata'));
        expect(video.currentTime).toBe(12);
        video.currentTime = 18;
        video.dispatchEvent(new Event('timeupdate'));
        video.dispatchEvent(new Event('error'));
        video.dispatchEvent(new Event('loadeddata'));
        video.dispatchEvent(new Event('playing'));
        video.dispatchEvent(new Event('ended'));

        expect(video.currentTime).toBe(18);
        // A paused element's position moves too (a seek): not playing.
        expect(timeUpdates).toEqual([
            { currentTime: 18, duration: 90, playing: false },
        ]);
        Object.defineProperty(video, 'paused', {
            configurable: true,
            value: false,
        });
        video.dispatchEvent(new Event('timeupdate'));
        expect(timeUpdates.at(-1)).toEqual({
            currentTime: 18,
            duration: 90,
            playing: true,
        });
        expect(playbackIssues[0]).toEqual(
            expect.objectContaining({
                code: 'unsupported-container',
                source: 'native',
                sourceUrl: 'https://example.test/video.ts',
            })
        );
        expect(playbackIssues.slice(1)).toEqual([null, null]);
        expect(playbackEnded).toHaveBeenCalledTimes(1);

        session.destroy();
        session.destroy();
        video.dispatchEvent(new Event('ended'));

        expect(playbackEnded).toHaveBeenCalledTimes(1);
        expect(removeEventListener).toHaveBeenCalledTimes(8);
    });

    it('reports a source that cannot load, but not a failed caption track', () => {
        const video = document.createElement('video');
        const source = document.createElement('source');
        const track = document.createElement('track');
        video.append(source, track);
        const emitPlaybackIssue = vi.fn();
        const session = new HtmlVideoElementSession({
            video,
            getChannelUrl: () => 'https://example.test/video.mkv',
            getStartTime: () => 0,
            emitPlaybackIssue,
            emitTimeUpdate: vi.fn(),
            emitPlaybackEnded: vi.fn(),
        });
        session.attach();

        track.dispatchEvent(new Event('error'));
        expect(emitPlaybackIssue).not.toHaveBeenCalled();

        source.dispatchEvent(new Event('error'));
        expect(emitPlaybackIssue).toHaveBeenCalledExactlyOnceWith(
            expect.objectContaining({
                code: 'unsupported-container',
                source: 'native',
            })
        );

        session.destroy();
        source.dispatchEvent(new Event('error'));
        expect(emitPlaybackIssue).toHaveBeenCalledTimes(1);
    });

    it('persists volume changes from the native video element', () => {
        const video = document.createElement('video');
        video.volume = 0.35;
        const session = createSession(video);
        localStorage.removeItem('volume');

        session.attach();
        video.dispatchEvent(new Event('volumechange'));

        expect(localStorage.getItem('volume')).toBe('0.35');
        session.destroy();
    });

    // Caption state belongs to WebVideoSourceTracks, which follows the active
    // source engine. The old play()-time one-shot ran before hls.js had added
    // its text tracks, which is what made the preference look like a no-op.
    it('leaves text tracks alone when playback starts', async () => {
        const video = document.createElement('video');
        const tracks = [
            { mode: 'showing' as TextTrackMode },
            { mode: 'showing' as TextTrackMode },
        ];
        Object.defineProperty(video, 'textTracks', {
            configurable: true,
            value: tracks,
        });
        vi.spyOn(video, 'play').mockResolvedValue(undefined);
        const session = createSession(video);

        session.play();
        await Promise.resolve();

        expect(tracks.map((track) => track.mode)).toEqual([
            'showing',
            'showing',
        ]);
    });

    it('swallows autoplay rejections', async () => {
        const video = document.createElement('video');
        vi.spyOn(video, 'play').mockRejectedValue(
            new Error('autoplay blocked')
        );
        const session = createSession(video);

        expect(() => session.play()).not.toThrow();
        await Promise.resolve();
    });

    it('reports and resumes on a catch-up archive clock when one is given', () => {
        const video = document.createElement('video');
        const timeUpdates: Array<{ currentTime: number; duration: number }> =
            [];
        const resumeAt = vi.fn();
        const session = createSession(video, {
            getStartTime: () => 120,
            timeline: () => ({
                position: () => 300,
                duration: () => 600,
                seekTo: () => undefined,
            }),
            resumeAt,
            emitTimeUpdate: (value) => timeUpdates.push(value),
        });

        session.attach();
        video.dispatchEvent(new Event('loadedmetadata'));
        const [seconds, seekElement] = resumeAt.mock.calls[0];
        expect(seconds).toBe(120);
        seekElement(7);
        expect(video.currentTime).toBe(7);
        video.dispatchEvent(new Event('timeupdate'));
        expect(timeUpdates.at(-1)).toEqual(
            expect.objectContaining({ currentTime: 300, duration: 600 })
        );
        session.destroy();
    });
});

function createSession(
    video: HTMLVideoElement,
    overrides: Partial<
        ConstructorParameters<typeof HtmlVideoElementSession>[0]
    > = {}
): HtmlVideoElementSession {
    return new HtmlVideoElementSession({
        video,
        getChannelUrl: () => undefined,
        getStartTime: () => 0,
        emitPlaybackIssue: vi.fn(),
        emitTimeUpdate: vi.fn(),
        emitPlaybackEnded: vi.fn(),
        ...overrides,
    });
}
