import { EpgProgram } from '@iptvnator/shared/interfaces';
import {
    EPG_REFRESH_BOUNDARY_GRACE_MS,
    EPG_REFRESH_GAP_DELAY_MS,
    EPG_REFRESH_MAX_DELAY_MS,
    EPG_UNKNOWN_COVERAGE_MS,
    EpgGapTracker,
    EPG_REFRESH_MIN_DELAY_MS,
    EpgRefreshTimer,
    nextEpgRefreshDelayMs,
} from './epg-refresh-schedule';

const NOW = Date.parse('2026-04-11T10:30:00.000Z');

function program(stop: string): EpgProgram {
    return {
        start: '2026-04-11T10:00:00.000Z',
        stop,
        channel: 'guide',
        title: 'Programme',
        desc: null,
        category: null,
    } as EpgProgram;
}

describe('nextEpgRefreshDelayMs', () => {
    it('waits until the earliest programme ends, plus a grace period', () => {
        const map = new Map<string, EpgProgram | null>([
            ['a', program('2026-04-11T11:00:00.000Z')],
            ['b', program('2026-04-11T10:34:00.000Z')],
            ['c', null],
        ]);

        expect(nextEpgRefreshDelayMs(map, NOW)).toBe(
            4 * 60_000 + EPG_REFRESH_BOUNDARY_GRACE_MS
        );
    });

    it('retries soon when a listed programme has already ended', () => {
        expect(
            nextEpgRefreshDelayMs(
                new Map([
                    ['a', program('2026-04-11T10:29:59.000Z')],
                    ['b', program('2026-04-11T14:00:00.000Z')],
                ]),
                NOW
            )
        ).toBe(EPG_REFRESH_MIN_DELAY_MS);
    });

    it('uses the maximum when nothing with a stop time is listed', () => {
        expect(nextEpgRefreshDelayMs(new Map(), NOW)).toBe(
            EPG_REFRESH_MAX_DELAY_MS
        );
        expect(
            nextEpgRefreshDelayMs(new Map([['b', program('not a date')]]), NOW)
        ).toBe(EPG_REFRESH_MAX_DELAY_MS);
    });

    it('clamps to the minimum and maximum delay', () => {
        expect(
            nextEpgRefreshDelayMs(
                new Map([['a', program('2026-04-11T10:30:01.000Z')]]),
                NOW
            )
        ).toBe(EPG_REFRESH_MIN_DELAY_MS);
        expect(
            nextEpgRefreshDelayMs(
                new Map([['a', program('2026-04-11T14:00:00.000Z')]]),
                NOW
            )
        ).toBe(EPG_REFRESH_MAX_DELAY_MS);
    });
});

describe('gaps in a guide', () => {
    it('caps the wait at the gap delay while a guided channel shows nothing', () => {
        const longShow = new Map([['a', program('2026-04-11T14:00:00.000Z')]]);
        expect(nextEpgRefreshDelayMs(longShow, NOW, true)).toBe(
            EPG_REFRESH_GAP_DELAY_MS
        );
        expect(nextEpgRefreshDelayMs(new Map(), NOW, true)).toBe(
            EPG_REFRESH_GAP_DELAY_MS
        );
    });

    it('treats a channel guided before as a gap whenever it shows nothing', () => {
        const tracker = new EpgGapTracker();
        const t0 = NOW;
        expect(
            tracker.hasGaps(
                new Map([['a', program('2026-04-11T11:00:00.000Z')]]),
                t0
            )
        ).toBe(false);
        expect(
            tracker.hasGaps(
                new Map<string, EpgProgram | null>([['a', null]]),
                t0 + 60 * 60_000
            )
        ).toBe(true);
    });

    it('polls a never-guided channel for a while, then treats it as not covered', () => {
        const tracker = new EpgGapTracker();
        const t0 = NOW;
        const empty = new Map<string, EpgProgram | null>([['b', null]]);

        // Opened between two programmes: the next one must still be found.
        expect(tracker.hasGaps(empty, t0)).toBe(true);
        expect(tracker.hasGaps(empty, t0 + EPG_UNKNOWN_COVERAGE_MS - 1)).toBe(
            true
        );
        // Still nothing after the window: not in this guide.
        expect(tracker.hasGaps(empty, t0 + EPG_UNKNOWN_COVERAGE_MS)).toBe(
            false
        );
    });

    it('starts over for another source scope, not for a refresh in the same one', () => {
        const tracker = new EpgGapTracker();
        const empty = new Map<string, EpgProgram | null>([['b', null]]);
        tracker.scopeTo('["https://guide.invalid/a.xml"]');
        tracker.hasGaps(empty, NOW);
        expect(tracker.hasGaps(empty, NOW + EPG_UNKNOWN_COVERAGE_MS)).toBe(
            false
        );

        tracker.scopeTo('["https://guide.invalid/a.xml"]');
        expect(tracker.hasGaps(empty, NOW + EPG_UNKNOWN_COVERAGE_MS + 1)).toBe(
            false
        );

        // Another guide may be between programmes for the same id.
        tracker.scopeTo('["https://guide.invalid/b.xml"]');
        expect(tracker.hasGaps(empty, NOW + EPG_UNKNOWN_COVERAGE_MS + 2)).toBe(
            true
        );
    });

    it('gives unguided channels a new window after new guide data', () => {
        const tracker = new EpgGapTracker();
        const empty = new Map<string, EpgProgram | null>([['b', null]]);
        tracker.hasGaps(empty, NOW);
        expect(tracker.hasGaps(empty, NOW + EPG_UNKNOWN_COVERAGE_MS)).toBe(
            false
        );
        tracker.restartDiscovery();
        expect(tracker.hasGaps(empty, NOW + EPG_UNKNOWN_COVERAGE_MS + 1)).toBe(
            true
        );
    });
});

describe('EpgRefreshTimer', () => {
    afterEach(() => jest.useRealTimers());

    it('keeps one pending refresh and can be cancelled', () => {
        jest.useFakeTimers();
        const timer = new EpgRefreshTimer();
        const first = jest.fn();
        const second = jest.fn();

        timer.schedule(1_000, first);
        timer.schedule(2_000, second);
        jest.advanceTimersByTime(2_000);
        expect(first).not.toHaveBeenCalled();
        expect(second).toHaveBeenCalledTimes(1);

        timer.schedule(1_000, first);
        timer.cancel();
        jest.advanceTimersByTime(5_000);
        expect(first).not.toHaveBeenCalled();
    });
});
