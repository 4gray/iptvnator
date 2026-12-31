import {
    findPlayingSource,
    grabChannelFrameSource,
} from './channel-frame-grab';

describe('findPlayingSource', () => {
    const mpvCanvas = (playing: boolean, width = 640) => {
        const canvas = document.createElement('canvas');
        canvas.setAttribute('data-embedded-mpv-frame', '');
        if (playing) canvas.setAttribute('data-playing', '');
        canvas.width = width;
        canvas.height = 360;
        return canvas;
    };

    it('takes the frame-copy canvas of a playing Embedded MPV session', () => {
        const host = document.createElement('div');
        const canvas = mpvCanvas(true);
        host.append(canvas);
        expect(findPlayingSource(host)).toEqual({
            image: canvas,
            width: 640,
            height: 360,
            drawnPerFrame: true,
        });
    });

    it('ignores a paused or empty MPV canvas and a paused video', () => {
        const host = document.createElement('div');
        host.append(mpvCanvas(false), mpvCanvas(true, 0));
        host.append(document.createElement('video'));
        expect(findPlayingSource(host)).toBeNull();
    });

    it('skips a playing multiview companion', () => {
        const host = document.createElement('div');
        const companion = document.createElement('app-second-stream');
        companion.append(mpvCanvas(true));
        const primary = mpvCanvas(true, 320);
        host.append(companion);
        expect(findPlayingSource(host)).toBeNull();
        host.append(primary);
        expect(findPlayingSource(host)?.image).toBe(primary);
    });
});

describe('grabChannelFrameSource', () => {
    it('waits for animation frames on a canvas drawn per frame', async () => {
        const raf = vi
            .spyOn(window, 'requestAnimationFrame')
            .mockImplementation((callback) => {
                callback(0);
                return 0;
            });
        // No 2D context in the test DOM: every attempt reads nothing.
        vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
            null
        );
        const result = await grabChannelFrameSource({
            image: document.createElement('canvas'),
            width: 640,
            height: 360,
            drawnPerFrame: true,
        });
        expect(result).toBeNull();
        expect(raf).toHaveBeenCalledTimes(12);
        vi.restoreAllMocks();
    });
});
