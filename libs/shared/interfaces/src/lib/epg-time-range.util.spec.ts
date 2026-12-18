import type { EpgProgram } from './epg-program.model';
import {
    epgProgramTimestampMs,
    formatEpgTimeRange,
} from './epg-time-range.util';

const local = (h: number, m: number) => new Date(2026, 4, 19, h, m).getTime();

function program(overrides: Partial<EpgProgram>): EpgProgram {
    return {
        start: '',
        stop: '',
        channel: 'news.example',
        title: 'Morning Desk',
        desc: null,
        category: null,
        ...overrides,
    } as EpgProgram;
}

describe('epg time range', () => {
    it('reads unix seconds first, then the ISO string', () => {
        const start = local(9, 0);
        expect(
            epgProgramTimestampMs(
                program({ startTimestamp: start / 1000 }),
                'start'
            )
        ).toBe(start);
        expect(
            epgProgramTimestampMs(
                program({ stop: new Date(start).toISOString() }),
                'stop'
            )
        ).toBe(start);
        expect(
            epgProgramTimestampMs(program({ startTimestamp: 0 }), 'start')
        ).toBeNull();
    });

    it('formats both ends in display time', () => {
        const range = program({
            startTimestamp: local(9, 5) / 1000,
            stopTimestamp: local(10, 30) / 1000,
        });
        expect(formatEpgTimeRange(range)).toBe('09:05 – 10:30');
        expect(formatEpgTimeRange(range, 60)).toBe('10:05 – 11:30');
    });

    it('gives nothing when an end is unknown', () => {
        expect(
            formatEpgTimeRange(program({ startTimestamp: local(9, 0) / 1000 }))
        ).toBeNull();
    });
});
