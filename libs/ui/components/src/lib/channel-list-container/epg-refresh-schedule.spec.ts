import { EpgProgram } from '@iptvnator/shared/interfaces';
import {
    EPG_REFRESH_BOUNDARY_GRACE_MS,
    EPG_REFRESH_MAX_DELAY_MS,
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
            ['b', program('2026-04-11T10:35:00.000Z')],
            ['c', null],
        ]);

        expect(nextEpgRefreshDelayMs(map, NOW)).toBe(
            5 * 60_000 + EPG_REFRESH_BOUNDARY_GRACE_MS
        );
    });

    it('uses the maximum when nothing is listed or everything has ended', () => {
        expect(nextEpgRefreshDelayMs(new Map(), NOW)).toBe(
            EPG_REFRESH_MAX_DELAY_MS
        );
        expect(
            nextEpgRefreshDelayMs(
                new Map([
                    ['a', program('2026-04-11T10:00:00.000Z')],
                    ['b', program('not a date')],
                ]),
                NOW
            )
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
