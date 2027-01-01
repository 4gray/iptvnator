import { MARKETING_LIVE_CHANNELS } from './marketing-live-fixtures';
import { generateSyntheticEpg } from './synthetic-epg';

const FROM = Date.UTC(2026, 11, 10) / 1000;
const TO = FROM + 3 * 86_400;

describe('synthetic EPG', () => {
    it('mixes short bulletins, films and long fictional sports broadcasts', () => {
        const programmes = generateSyntheticEpg('fixture-channel', FROM, TO);
        const durations = new Set(
            programmes.map((p) => (p.stop - p.start) / 60)
        );
        for (const minutes of [15, 60, 105, 120, 180]) {
            expect(durations.has(minutes)).toBe(true);
        }
        expect(programmes.some((p) => p.title.startsWith('Football:'))).toBe(
            true
        );
        expect(
            programmes.some((p) => p.title.startsWith('American Football:'))
        ).toBe(true);
        expect(programmes.some((p) => p.title.startsWith('Ice Hockey:'))).toBe(
            true
        );
    });

    it('covers the whole requested window with consecutive whole programmes', () => {
        const programmes = generateSyntheticEpg('fixture-channel', FROM, TO);
        expect(programmes[0].start).toBeLessThanOrEqual(FROM);
        expect(programmes.at(-1)?.stop).toBeGreaterThanOrEqual(TO);
        expect(new Set(programmes.map((p) => p.id)).size).toBe(
            programmes.length
        );
        programmes.forEach((programme, index) => {
            expect(programme.stop).toBeGreaterThan(programme.start);
            expect(programme.stop - programme.start).toBeGreaterThanOrEqual(
                600
            );
            if (index) expect(programme.start).toBe(programmes[index - 1].stop);
        });
        expect(
            programmes.some(
                (p) =>
                    Math.floor(p.start / 86_400) !==
                    Math.floor((p.stop - 1) / 86_400)
            )
        ).toBe(true);
    });

    it('keeps overlapping windows and requests across UTC midnight identical', () => {
        const programmes = generateSyntheticEpg('fixture-channel', FROM, TO);
        generateSyntheticEpg('unrelated-channel', FROM, TO);
        expect(generateSyntheticEpg('fixture-channel', FROM, TO)).toEqual(
            programmes
        );
        const narrowFrom = FROM + 86_400 - 60;
        const narrowTo = FROM + 86_400 + 60;
        expect(
            generateSyntheticEpg('fixture-channel', narrowFrom, narrowTo)
        ).toEqual(
            programmes.filter((p) => p.stop > narrowFrom && p.start < narrowTo)
        );
    });

    it('varies every marketing channel, preserving its programme profile', () => {
        const starts: number[] = [];
        for (const channel of MARKETING_LIVE_CHANNELS) {
            const programmes = generateSyntheticEpg(
                channel.name,
                FROM,
                TO,
                channel.epgProgrammes
            );
            expect(
                new Set(programmes.map((p) => p.title)).size
            ).toBeGreaterThanOrEqual(10);
            expect(
                programmes.every(
                    (p, index) =>
                        !index ||
                        (p.title !== programmes[index - 1].title &&
                            p.start === programmes[index - 1].stop)
                )
            ).toBe(true);
            expect(
                new Set(programmes.map((p) => p.stop - p.start)).size
            ).toBeGreaterThan(2);
            expect(
                programmes.every((p) =>
                    channel.epgProgrammes.some(
                        (template) => template.title === p.title
                    )
                )
            ).toBe(true);
            const current = programmes.filter(
                (p) => p.start <= FROM && p.stop > FROM
            );
            expect(current).toHaveLength(1);
            starts.push(current[0].start);
        }
        expect(new Set(starts).size).toBeGreaterThan(4);
        expect(starts.some((start) => start % 1800 !== 0)).toBe(true);
    });

    it('starts each broadcast block with a matching feature and keeps early-morning requests stable', () => {
        const hour = 3600;
        const { name, epgProgrammes } = MARKETING_LIVE_CHANNELS[0];
        const schedule = generateSyntheticEpg(name, FROM, TO, epgProgrammes);
        const slots = new Map(epgProgrammes.map((p) => [p.title, p.daypart]));
        // The first demo station starts its broadcast day at 05:15 UTC.
        for (const [time, slot] of [
            [5, 'morning'],
            [11, 'daytime'],
            [17, 'evening'],
            [22, 'overnight'],
        ] as const) {
            const start = FROM + time * hour + 15 * 60;
            const feature = schedule.find((p) => p.start >= start);
            expect(feature && slots.get(feature.title)).toBe(slot);
        }
        const from = FROM + 5 * hour;
        const to = FROM + 6 * hour;
        expect(generateSyntheticEpg(name, from, to, epgProgrammes)).toEqual(
            schedule.filter((p) => p.stop > from && p.start < to)
        );
    });

    it('returns no programmes for empty windows and rejects invalid durations', () => {
        expect(generateSyntheticEpg('fixture', FROM, FROM)).toEqual([]);
        expect(generateSyntheticEpg('fixture', FROM, TO, [])).toEqual([]);
        expect(() =>
            generateSyntheticEpg('fixture', FROM, TO, [
                { title: 'Invalid', category: 'News', durations: [0] },
            ])
        ).toThrow('positive finite');
    });
});
