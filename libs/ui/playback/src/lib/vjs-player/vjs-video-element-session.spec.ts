import { VjsVideoElementSession } from './vjs-video-element-session';

describe('VjsVideoElementSession', () => {
    it('binds native playback events once and forwards them', () => {
        const clearPlaybackIssue = vi.fn();
        const emitPlaybackEnded = vi.fn();
        const video = document.createElement('video');
        const addEventListener = vi.spyOn(video, 'addEventListener');
        const session = new VjsVideoElementSession({
            clearPlaybackIssue,
            emitPlaybackEnded,
        });

        session.bind(video);
        session.bind(video);
        video.dispatchEvent(new Event('loadeddata'));
        video.dispatchEvent(new Event('playing'));
        video.dispatchEvent(new Event('ended'));

        expect(addEventListener).toHaveBeenCalledTimes(3);
        expect(clearPlaybackIssue).toHaveBeenCalledTimes(2);
        expect(emitPlaybackEnded).toHaveBeenCalledTimes(1);
        expect(session.video()).toBe(video);
    });

    it('detaches the old Tech video before binding its replacement', () => {
        const clearPlaybackIssue = vi.fn();
        const emitPlaybackEnded = vi.fn();
        const firstVideo = document.createElement('video');
        const secondVideo = document.createElement('video');
        const firstRemoveEventListener = vi.spyOn(
            firstVideo,
            'removeEventListener'
        );
        const session = new VjsVideoElementSession({
            clearPlaybackIssue,
            emitPlaybackEnded,
        });

        session.bind(firstVideo);
        session.bind(secondVideo);
        firstVideo.dispatchEvent(new Event('ended'));
        secondVideo.dispatchEvent(new Event('ended'));

        expect(firstRemoveEventListener).toHaveBeenCalledTimes(3);
        expect(emitPlaybackEnded).toHaveBeenCalledTimes(1);
        expect(session.video()).toBe(secondVideo);
    });

    it('destroys idempotently and ignores events from the detached video', () => {
        const clearPlaybackIssue = vi.fn();
        const emitPlaybackEnded = vi.fn();
        const video = document.createElement('video');
        const removeEventListener = vi.spyOn(video, 'removeEventListener');
        const session = new VjsVideoElementSession({
            clearPlaybackIssue,
            emitPlaybackEnded,
        });

        session.bind(video);
        session.destroy();
        session.destroy();
        video.dispatchEvent(new Event('loadeddata'));
        video.dispatchEvent(new Event('ended'));

        expect(removeEventListener).toHaveBeenCalledTimes(3);
        expect(clearPlaybackIssue).not.toHaveBeenCalled();
        expect(emitPlaybackEnded).not.toHaveBeenCalled();
        expect(session.video()).toBeNull();
    });
});
