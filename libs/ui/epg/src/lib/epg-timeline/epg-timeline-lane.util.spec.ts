import { EpgProgram } from '@iptvnator/shared/interfaces';
import {
    resolveTimelineLane,
    TimelineLaneEntry,
} from './epg-timeline-lane.util';

const DAY = new Date(2026, 5, 28, 0, 0, 0, 0).getTime();

function at(time: string): number {
    const [hours, minutes] = time.split(':').map(Number);
    return DAY + (hours * 60 + minutes) * 60_000;
}

function entry(
    start: string,
    stop: string,
    title: string,
    desc: string | null = null
): TimelineLaneEntry {
    const program: EpgProgram = {
        start: new Date(at(start)).toISOString(),
        stop: new Date(at(stop)).toISOString(),
        channel: 'ch',
        title,
        desc,
        category: null,
    };
    return { program, startMs: at(start), stopMs: at(stop) };
}

function sorted(entries: TimelineLaneEntry[]): TimelineLaneEntry[] {
    return entries.slice().sort((left, right) => left.startMs - right.startMs);
}

function titles(entries: readonly TimelineLaneEntry[]): string[] {
    return entries.map((item) => item.program.title);
}

function expectLane(entries: readonly TimelineLaneEntry[]): void {
    entries.forEach((item, index) => {
        const next = entries[index + 1];
        expect(item.stopMs).toBeGreaterThan(item.startMs);
        if (next) {
            expect(item.stopMs).toBeLessThanOrEqual(next.startMs);
        }
    });
}

describe('resolveTimelineLane', () => {
    it('returns a schedule without overlaps unchanged', () => {
        const entries = [
            entry('06:00', '06:30', 'A'),
            entry('06:30', '07:00', 'B'),
            entry('07:10', '08:00', 'C'),
        ];
        const lane = resolveTimelineLane(entries);
        expect(lane).toEqual(entries);
        expect(lane[0]).toBe(entries[0]);
    });

    it('keeps one of two programmes in the same slot, the more informative', () => {
        const lane = resolveTimelineLane([
            entry('06:00', '06:30', 'Bare'),
            entry('06:00', '06:30', 'Described', 'What it is about'),
            entry('06:30', '07:00', 'Next'),
        ]);
        expect(titles(lane)).toEqual(['Described', 'Next']);
    });

    it('keeps one schedule when the same one arrives shifted by ten minutes', () => {
        const base = [
            entry('06:00', '06:30', 'S1'),
            entry('06:30', '06:55', 'S2'),
            entry('06:55', '07:25', 'S3'),
            entry('07:25', '08:20', 'S4'),
        ];
        const shifted = [
            entry('06:10', '06:40', 'T1'),
            entry('06:40', '07:05', 'T2'),
            entry('07:05', '07:35', 'T3'),
        ];
        const lane = resolveTimelineLane(sorted([...base, ...shifted]));
        expect(titles(lane)).toEqual(['S1', 'S2', 'S3', 'S4']);
        expectLane(lane);
    });

    it('picks the chain that covers more air time over a single long programme', () => {
        // Two regional variants: 11:05–11:55 + 11:55–12:45 against 11:15–12:45.
        const lane = resolveTimelineLane(
            sorted([
                entry('10:20', '11:05', 'Before'),
                entry('11:05', '11:55', 'First'),
                entry('11:15', '12:45', 'Variant'),
                entry('11:55', '12:45', 'Second'),
                entry('12:45', '13:00', 'News'),
            ])
        );
        expect(titles(lane)).toEqual(['Before', 'First', 'Second', 'News']);
        expectLane(lane);
    });

    it('shortens a small overrun to the next start instead of dropping it', () => {
        const lane = resolveTimelineLane([
            entry('16:00', '17:05', 'Overruns'),
            entry('17:00', '18:00', 'On time'),
        ]);
        expect(titles(lane)).toEqual(['Overruns', 'On time']);
        expect(lane[0].stopMs).toBe(at('17:00'));
        expect(lane[1].startMs).toBe(at('17:00'));
    });

    it('survives a chain of small overruns', () => {
        const lane = resolveTimelineLane([
            entry('16:00', '17:05', 'A'),
            entry('17:00', '18:05', 'B'),
            entry('18:00', '19:05', 'C'),
        ]);
        expect(titles(lane)).toEqual(['A', 'B', 'C']);
        expectLane(lane);
    });

    it('drops a programme nested inside a longer one', () => {
        const lane = resolveTimelineLane([
            entry('20:00', '22:00', 'Film'),
            entry('20:30', '21:00', 'Nested'),
            entry('22:00', '22:30', 'After'),
        ]);
        expect(titles(lane)).toEqual(['Film', 'After']);
    });

    it('keeps a lane when short programmes overlap each other', () => {
        const lane = resolveTimelineLane(
            sorted([
                entry('06:00', '06:15', 'A', 'x'),
                entry('06:07', '06:17', 'B', 'x'),
                entry('06:13', '06:25', 'C', 'x'),
                entry('06:14', '06:15', 'D', 'x'),
            ])
        );
        expect(lane.length).toBeGreaterThan(0);
        expectLane(lane);
    });

    it('never shortens a programme by more than half', () => {
        const lane = resolveTimelineLane([
            entry('06:00', '06:04', 'Four minutes'),
            entry('06:01', '07:00', 'Long'),
        ]);
        expect(titles(lane)).toEqual(['Long']);
    });

    it('never returns overlapping or empty programmes', () => {
        let seed = 7;
        const random = () => {
            seed = (seed * 1103515245 + 12345) % 2147483648;
            return seed / 2147483648;
        };
        const entries: TimelineLaneEntry[] = [];
        for (let index = 0; index < 300; index++) {
            const startMin = Math.floor(random() * 1380);
            const duration = 1 + Math.floor(random() * (index % 2 ? 59 : 8));
            const format = (minutes: number) =>
                `${Math.floor(minutes / 60)}:${minutes % 60}`;
            entries.push(
                entry(format(startMin), format(startMin + duration), `${index}`)
            );
        }
        const lane = resolveTimelineLane(sorted(entries));
        expect(lane.length).toBeGreaterThan(0);
        expectLane(lane);
    });
});
