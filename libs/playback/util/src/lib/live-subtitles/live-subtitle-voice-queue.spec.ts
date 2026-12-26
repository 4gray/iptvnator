import type { LiveSubtitleVoiceClip } from './live-subtitle-protocol';
import { LiveSubtitleVoiceQueue } from './live-subtitle-voice-queue';

function clip(
    start: number,
    end: number,
    seconds = end - start
): LiveSubtitleVoiceClip {
    return {
        start,
        end,
        sampleRate: 100,
        pcm: new Int16Array(Math.round(seconds * 100)),
    };
}

describe('LiveSubtitleVoiceQueue', () => {
    it('offers a line when the picture reaches its phrase, once', () => {
        const queue = new LiveSubtitleVoiceQueue();
        const line = clip(10, 12);
        queue.add(line, 4);

        expect(queue.take(9.9)).toBeNull();
        expect(queue.take(10)).toBe(line);
        expect(queue.take(10.1)).toBeNull();
    });

    it('offers lines in the order of their phrases, whatever order they came in', () => {
        const queue = new LiveSubtitleVoiceQueue();
        const second = clip(20, 22);
        const first = clip(10, 12);
        queue.add(second, 0);
        queue.add(first, 0);

        expect(queue.take(11)).toBe(first);
        expect(queue.take(21)).toBe(second);
    });

    it('skips a line that waited too long behind another', () => {
        const queue = new LiveSubtitleVoiceQueue();
        const waited = clip(10, 12);
        const next = clip(14, 16);
        queue.add(waited, 0);
        queue.add(next, 0);

        // The line before them ran until 15: four seconds is the limit.
        expect(queue.take(15)).toBe(next);
        expect(queue.take(15)).toBeNull();
    });

    it('speaks a line that arrives after its phrase from its arrival', () => {
        const queue = new LiveSubtitleVoiceQueue();
        const late = clip(10, 12);
        queue.add(late, 18);

        expect(queue.take(18.1)).toBe(late);
    });

    it('does not hold a line back behind an earlier one that came late', () => {
        const queue = new LiveSubtitleVoiceQueue();
        const later = clip(10, 12);
        const earlier = clip(5, 7);
        queue.add(later, 8);
        // Arrived at 20 after a seek back to 9 was already under way.
        queue.add(earlier, 20);

        expect(queue.take(10)).toBe(later);
    });

    it('lets a phrase heard again replace its earlier line', () => {
        const queue = new LiveSubtitleVoiceQueue();
        queue.add(clip(10, 14), 0);
        const again = clip(10.2, 14.1);
        queue.add(again, 0);

        expect(queue.size).toBe(1);
        expect(queue.take(10.3)).toBe(again);
    });

    it('speaks lines again after a seek back, and not what lies before the new place', () => {
        const queue = new LiveSubtitleVoiceQueue();
        const early = clip(10, 12);
        const later = clip(20, 22);
        queue.add(early, 0);
        queue.add(later, 0);
        expect(queue.take(10)).toBe(early);
        expect(queue.take(20)).toBe(later);

        queue.rewind(19);

        expect(queue.take(19)).toBeNull();
        expect(queue.take(20)).toBe(later);
    });

    it('forgets lines far behind the playhead and everything on clear', () => {
        const queue = new LiveSubtitleVoiceQueue();
        queue.add(clip(10, 12), 0);
        queue.add(clip(100, 102), 0);

        queue.prune(60);
        expect(queue.size).toBe(1);

        queue.clear();
        expect(queue.size).toBe(0);
    });

    it('drops what is farthest ahead when it holds too much speech', () => {
        const queue = new LiveSubtitleVoiceQueue();
        const near = clip(10, 20, 700);
        queue.add(near, 0);
        queue.add(clip(30, 40, 700), 0);

        expect(queue.size).toBe(1);
        expect(queue.take(10)).toBe(near);
    });
});
