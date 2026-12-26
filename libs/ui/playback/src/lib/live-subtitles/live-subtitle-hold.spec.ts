import { LiveSubtitleHold } from './live-subtitle-hold';
import { FakeVideo } from './live-subtitles.spec-helpers';

function setup(leadSeconds = 12) {
    const video = new FakeVideo();
    video.currentTime = 100;
    let now = 0;
    const hold = new LiveSubtitleHold(video.asVideo(), leadSeconds, () => now);
    return {
        video,
        hold,
        advance: (milliseconds: number) => {
            now += milliseconds;
        },
    };
}

describe('LiveSubtitleHold', () => {
    it('holds a live picture until the audio is far enough ahead', () => {
        const { video, hold, advance } = setup();
        expect(hold.update(null, true)).toBeNull();
        // Buffered audio is still being read: no decision yet.
        expect(hold.update(101, true)).toBeNull();
        expect(video.paused).toBe(false);
        advance(1100);
        expect(hold.update(102, true)).toBeCloseTo(10, 5);
        expect(video.paused).toBe(true);
        advance(5000);
        expect(hold.update(107, true)).toBeCloseTo(5, 5);
        advance(5000);
        expect(hold.update(112.1, true)).toBeNull();
        expect(video.paused).toBe(false);
        expect(video.pauses).toBe(1);
        // Once is all: playing behind the broadcast keeps the lead.
        expect(hold.update(105, true)).toBeNull();
        expect(video.pauses).toBe(1);
    });

    it('does not hold a stream that already has the lead', () => {
        const { video, hold, advance } = setup();
        expect(hold.update(101, true)).toBeNull();
        advance(500);
        expect(hold.update(113, true)).toBeNull();
        advance(2000);
        expect(hold.update(101, true)).toBeNull();
        expect(video.pauses).toBe(0);
    });

    it.each([
        ['a film', (s: ReturnType<typeof setup>) => s.hold.update(101, false)],
        [
            'a paused picture',
            (s: ReturnType<typeof setup>) => {
                s.video.paused = true;
                return s.hold.update(101, true);
            },
        ],
        ['no lead wanted', () => setup(0).hold.update(101, true)],
    ])('leaves %s alone', (_name, update) => {
        const state = setup();
        expect(update(state)).toBeNull();
        state.advance(2000);
        expect(state.hold.update(101, true)).toBeNull();
        expect(state.video.pauses).toBe(0);
    });

    it('ends when the viewer presses play', () => {
        const { video, hold, advance } = setup();
        hold.update(101, true);
        advance(1100);
        hold.update(101.5, true);
        expect(video.paused).toBe(true);
        void video.play();
        expect(hold.update(102, true)).toBeNull();
        expect(video.plays).toBe(1);
    });

    it('gives up when the audio stops growing', () => {
        const { video, hold, advance } = setup();
        hold.update(101, true);
        advance(1100);
        expect(hold.update(102, true)).not.toBeNull();
        advance(3000);
        expect(hold.update(102, true)).not.toBeNull();
        advance(1500);
        expect(hold.update(102, true)).toBeNull();
        expect(video.paused).toBe(false);
    });

    it('never holds longer than the lead plus slack', () => {
        const { video, hold, advance } = setup();
        hold.update(101, true);
        advance(1100);
        let audioEnd = 101;
        for (let second = 0; second < 25; second += 1) {
            advance(1000);
            audioEnd += 0.1;
            hold.update(audioEnd, true);
        }
        expect(video.paused).toBe(false);
        expect(video.plays).toBe(1);
    });

    it('resumes on release and tolerates a release without a hold', () => {
        const idle = setup();
        idle.hold.release();
        expect(idle.video.plays).toBe(0);

        const { video, hold, advance } = setup();
        hold.update(101, true);
        advance(1100);
        hold.update(101.5, true);
        hold.release();
        expect(video.paused).toBe(false);
        expect(hold.update(101.5, true)).toBeNull();
    });
});
