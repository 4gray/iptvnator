import type { ArchiveSeekSource } from '@iptvnator/shared/interfaces';
import { MpegTsArchiveTimeline } from './vjs-mpegts-archive';

const ARCHIVE: ArchiveSeekSource = {
    durationSeconds: 3600,
    stepSeconds: 60,
    urls: Array.from(
        { length: 60 },
        (_, minute) => `http://demo.example/archive/${minute}.ts`
    ),
};

class FakeVideo extends EventTarget {
    currentTime = 0;
    paused = false;
    ranges: [number, number][] = [];
    get buffered(): TimeRanges {
        const ranges = this.ranges;
        return {
            length: ranges.length,
            start: (index: number) => ranges[index][0],
            end: (index: number) => ranges[index][1],
        } as TimeRanges;
    }
}

function setup(source: ArchiveSeekSource | null = ARCHIVE) {
    const video = new FakeVideo();
    let current: FakeVideo | null = video;
    const reopen = jest.fn((url: string) => {
        video.currentTime = 0;
        video.ranges = [];
        timeline.opened(url);
    });
    const timeline = new MpegTsArchiveTimeline({
        source: () => source,
        video: () => current as unknown as HTMLVideoElement,
        reopen,
    });
    timeline.opened(ARCHIVE.urls[0]);
    return {
        video,
        reopen,
        timeline,
        detach: () => (current = null),
    };
}

describe('MpegTsArchiveTimeline', () => {
    it('spans the whole archive on the archive clock', () => {
        const { video, timeline } = setup();
        video.currentTime = 42;

        expect(timeline.active()).toBe(timeline);
        expect(timeline.duration()).toBe(3600);
        expect(timeline.position()).toBe(42);
    });

    it('is inactive without an archive or a playing element', () => {
        expect(setup(null).timeline.active()).toBeNull();
        expect(setup({ ...ARCHIVE, urls: [] }).timeline.active()).toBeNull();
        const { timeline, detach } = setup();
        detach();
        expect(timeline.active()).toBeNull();
        expect(timeline.position()).toBe(0);
        expect(setup(null).timeline.duration()).toBeNaN();
    });

    it('seeks inside the buffered part on the element', () => {
        const { video, reopen, timeline } = setup();
        video.ranges = [[0, 180]];
        video.currentTime = 10;

        timeline.seekTo(120);

        expect(reopen).not.toHaveBeenCalled();
        expect(video.currentTime).toBe(120);
    });

    it('reopens the stream at the minute before a target past the buffer', () => {
        const { video, reopen, timeline } = setup();
        video.ranges = [[0, 180]];

        timeline.seekTo(40 * 60 + 25);

        expect(reopen).toHaveBeenCalledWith(ARCHIVE.urls[40], true);
        // Reported at the target while the skip waits for data.
        expect(timeline.position()).toBe(40 * 60 + 25);

        video.ranges = [[0, 10]];
        video.dispatchEvent(new Event('progress'));
        expect(video.currentTime).toBe(0);

        video.ranges = [[0, 30]];
        video.dispatchEvent(new Event('progress'));
        expect(video.currentTime).toBe(25);
        expect(timeline.position()).toBe(40 * 60 + 25);
    });

    it('skips once the target is buffered even when the range starts late', () => {
        const { video, timeline } = setup();
        timeline.seekTo(10 * 60 + 25);

        video.ranges = [[1, 30]];
        video.dispatchEvent(new Event('progress'));

        expect(video.currentTime).toBe(25);
    });

    it('reopens for a target the browser evicted and keeps a paused player paused', () => {
        const { video, reopen, timeline } = setup();
        video.ranges = [[120, 300]];
        video.currentTime = 150;
        video.paused = true;

        timeline.seekTo(60);

        expect(reopen).toHaveBeenCalledWith(ARCHIVE.urls[1], false);
    });

    it('reopens for a target before the open stream and clamps to the archive', () => {
        const { video, reopen, timeline } = setup();
        timeline.seekTo(30 * 60);
        reopen.mockClear();
        video.ranges = [[0, 120]];

        timeline.seekTo(5 * 60);
        expect(reopen).toHaveBeenLastCalledWith(ARCHIVE.urls[5], true);

        timeline.seekTo(99_999);
        expect(reopen).toHaveBeenLastCalledWith(ARCHIVE.urls[59], true);
        timeline.seekTo(Number.NaN);
        expect(reopen).toHaveBeenCalledTimes(2);
    });

    it('applies the resume point once per opened stream, not after a seek reopen', () => {
        const { reopen, timeline } = setup();
        const seekElement = jest.fn();

        timeline.resumeAt(4 * 60, seekElement);
        expect(reopen).toHaveBeenLastCalledWith(ARCHIVE.urls[4], true);

        timeline.resumeAt(4 * 60, seekElement);
        expect(reopen).toHaveBeenCalledTimes(1);
        expect(seekElement).not.toHaveBeenCalled();
    });

    it('seeks the element for a resume point without an archive', () => {
        const { timeline } = setup(null);
        const seekElement = jest.fn();

        timeline.resumeAt(42, seekElement);
        timeline.resumeAt(0, seekElement);

        expect(seekElement).toHaveBeenCalledTimes(1);
        expect(seekElement).toHaveBeenCalledWith(42);
    });

    it('drops a pending skip on a new seek and on destroy', () => {
        const { video, timeline } = setup();
        timeline.seekTo(10 * 60 + 30);
        video.ranges = [[0, 5]];
        video.currentTime = 2;

        timeline.seekTo(10 * 60 + 4);
        video.ranges = [[0, 60]];
        video.dispatchEvent(new Event('progress'));
        expect(video.currentTime).toBe(4);

        timeline.seekTo(20 * 60 + 30);
        timeline.destroy();
        video.ranges = [[0, 60]];
        video.dispatchEvent(new Event('progress'));
        expect(video.currentTime).toBe(0);
        expect(timeline.position()).toBe(0);
    });
});
