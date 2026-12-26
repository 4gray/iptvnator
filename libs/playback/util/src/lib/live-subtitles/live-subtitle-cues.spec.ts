import { LiveSubtitleCueStore, splitCue } from './live-subtitle-cues';

describe('LiveSubtitleCueStore', () => {
    it('shows a cue from its start until its end', () => {
        const store = new LiveSubtitleCueStore();
        store.add(
            10,
            14,
            'A line long enough to need its whole time on screen'
        );
        expect(store.activeAt(9.9)).toBeNull();
        expect(store.activeAt(10)?.text).toContain('A line');
        expect(store.activeAt(13.9)).not.toBeNull();
        expect(store.activeAt(14.1)).toBeNull();
    });

    it('lets a short phrase linger long enough to read, but not into the next', () => {
        const store = new LiveSubtitleCueStore();
        store.add(10, 10.3, 'Yes.');
        expect(store.activeAt(11.1)?.text).toBe('Yes.');
        expect(store.activeAt(11.3)).toBeNull();
        store.add(10.8, 12, 'No.');
        expect(store.activeAt(10.7)?.text).toBe('Yes.');
        expect(store.activeAt(10.9)?.text).toBe('No.');
    });

    it('keeps cues in time order whatever order they arrive in', () => {
        const store = new LiveSubtitleCueStore();
        store.add(30, 32, 'third');
        store.add(10, 12, 'first');
        store.add(20, 22, 'second');
        expect(store.activeAt(21)?.text).toBe('second');
        expect(store.nextStartAfter(12)).toBe(20);
        expect(store.nextStartAfter(40)).toBeNull();
    });

    it('replaces a phrase that is heard again', () => {
        const store = new LiveSubtitleCueStore();
        store.add(10, 14, 'old wording');
        store.add(10.2, 14.1, 'new wording');
        expect(store.size).toBe(1);
        expect(store.activeAt(12)?.text).toBe('new wording');
    });

    it('knows a span it already holds cues for', () => {
        const store = new LiveSubtitleCueStore();
        expect(store.covers(10, 14)).toBe(false);
        store.add(10, 12.5, 'first half and a little more');
        expect(store.covers(10, 14)).toBe(true);
        expect(store.covers(11.5, 15)).toBe(false);
        expect(store.covers(20, 24)).toBe(false);
        expect(store.covers(12, 12)).toBe(false);
    });

    it('forgets what is far behind the playhead', () => {
        const store = new LiveSubtitleCueStore();
        store.add(10, 12, 'old');
        store.add(2000, 2002, 'recent');
        store.prune(2001);
        expect(store.size).toBe(1);
        store.clear();
        expect(store.size).toBe(0);
    });
});

describe('splitCue', () => {
    it('leaves a short phrase whole and tidies its spaces', () => {
        expect(splitCue(1, 3, '  One   short\nline ')).toEqual([
            { start: 1, end: 3, text: 'One short line' },
        ]);
    });

    it('splits a long phrase at the sentence end nearest the middle', () => {
        const first = 'The tram line opens in spring, two months early.';
        const second =
            'Residents are glad, because the ride now takes twelve minutes.';
        const cues = splitCue(10, 20, `${first} ${second}`);
        expect(cues.map((cue) => cue.text)).toEqual([first, second]);
        expect(cues[0].start).toBe(10);
        expect(cues[0].end).toBe(cues[1].start);
        expect(cues[1].end).toBe(20);
        expect(cues[0].end).toBeGreaterThan(13);
        expect(cues[0].end).toBeLessThan(16);
    });

    it('falls back to a comma, then to a space', () => {
        const comma = `${'word '.repeat(11).trim()}, ${'word '.repeat(11).trim()}`;
        expect(splitCue(0, 10, comma)[0].text.endsWith(',')).toBe(true);
        const spaces = 'word '.repeat(24).trim();
        expect(splitCue(0, 10, spaces)).toHaveLength(2);
        expect(splitCue(0, 10, 'x'.repeat(200))).toHaveLength(1);
    });
});
