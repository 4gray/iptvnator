import {
    STANDBY_ART,
    STANDBY_ART_UNITS,
    STANDBY_PEEK_ART,
    standbyRings,
    standbyWirePaths,
} from './standby-art';

describe('standby art', () => {
    it('keeps every wave and plug inside the drawing', () => {
        for (const art of [...Object.values(STANDBY_ART), STANDBY_PEEK_ART]) {
            const plug = 'plug' in art ? art.plug : null;
            const points = [...art.waves, ...(plug ? [plug] : [])];
            for (const point of points) {
                expect(point.x).toBeGreaterThanOrEqual(0);
                expect(point.x).toBeLessThanOrEqual(STANDBY_ART_UNITS);
                expect(point.y).toBeGreaterThanOrEqual(0);
                expect(point.y).toBeLessThanOrEqual(STANDBY_ART_UNITS);
            }
        }
    });

    it('spreads the rings of a wave over its period', () => {
        const rings = standbyRings(STANDBY_ART.welcome);

        expect(rings).toHaveLength(5);
        const delays = rings.slice(0, 3).map((ring) => ring.delay);
        expect(delays[0]).toBeCloseTo(0);
        expect(delays[1]).toBeCloseTo(-14 / 3);
        expect(delays[2]).toBeCloseTo(-28 / 3);
        // Still frames (reduced motion) sit apart, none at the full reach.
        expect(rings.slice(0, 3).map((ring) => ring.rest)).toEqual([
            0.25, 0.5, 0.75,
        ]);
    });
});

describe('standbyWirePaths', () => {
    const mascot = { left: 800, top: 300, width: 627, height: 627 };
    const plug = { x: 200, y: 400 };
    const card = (top: number, width = 600) => ({
        left: 40,
        top,
        width,
        height: 100,
    });

    it('runs from the middle of each card edge to the plug', () => {
        expect(standbyWirePaths([card(100), card(220)], mascot, plug)).toEqual([
            'M640,150 C783,150 757,500 900,500',
            'M640,270 C783,270 757,500 900,500',
        ]);
    });

    it('draws nothing without a plug, a visible mascot or a card', () => {
        expect(standbyWirePaths([card(100)], mascot, null)).toEqual([]);
        expect(
            standbyWirePaths([card(100)], { ...mascot, width: 0 }, plug)
        ).toEqual([]);
        expect(standbyWirePaths([], mascot, plug)).toEqual([]);
    });

    it('draws nothing when a card reaches too close to the mascot', () => {
        expect(
            standbyWirePaths([card(100), card(220, 820)], mascot, plug)
        ).toEqual([]);
    });
});
