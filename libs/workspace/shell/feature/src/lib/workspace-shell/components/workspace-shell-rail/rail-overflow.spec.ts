import {
    RAIL_OVERFLOW_HYSTERESIS_PX,
    resolveRailOverflowCount,
    splitRailLinks,
} from './rail-overflow';

const SLOT = 46;
const base = { candidates: 6, current: 0, slot: SLOT, overflow: 0, spare: 0 };

describe('resolveRailOverflowCount', () => {
    it('keeps every link while they fit', () => {
        expect(resolveRailOverflowCount({ ...base, spare: 120 })).toBe(0);
    });

    it('moves the fewest links that make room, counting the trigger', () => {
        // 30px short: one link and the slot the trigger takes.
        expect(resolveRailOverflowCount({ ...base, overflow: 30 })).toBe(2);
        expect(resolveRailOverflowCount({ ...base, overflow: 137 })).toBe(4);
        // Already open: the trigger is part of the measurement.
        expect(
            resolveRailOverflowCount({ ...base, current: 2, overflow: 40 })
        ).toBe(3);
    });

    it('never moves more than may yield, nor a lone link', () => {
        expect(resolveRailOverflowCount({ ...base, overflow: 900 })).toBe(6);
        expect(
            resolveRailOverflowCount({ ...base, candidates: 1, overflow: 60 })
        ).toBe(0);
    });

    it('brings links back only with room to spare', () => {
        const open = { ...base, current: 4 };
        expect(resolveRailOverflowCount({ ...open, spare: SLOT })).toBe(4);
        expect(
            resolveRailOverflowCount({
                ...open,
                spare: SLOT + RAIL_OVERFLOW_HYSTERESIS_PX,
            })
        ).toBe(3);
        // Two would leave one in the menu: it keeps two.
        expect(
            resolveRailOverflowCount({
                ...open,
                spare: 2 * SLOT + RAIL_OVERFLOW_HYSTERESIS_PX + 20,
            })
        ).toBe(2);
        // Room for all once the trigger's own slot is counted.
        expect(
            resolveRailOverflowCount({
                ...open,
                spare: 3 * SLOT + RAIL_OVERFLOW_HYSTERESIS_PX,
            })
        ).toBe(0);
    });

    it('counts the chrome of a group that returns with its links', () => {
        // Two tools left with their divider (11px). The rail overflowed by
        // 1px, so hiding them freed 2 slots + 11px, less the trigger's slot.
        const open = { ...base, candidates: 2, current: 2, chrome: 11 };
        const spare = 2 * SLOT + 11 - SLOT - 1;
        expect(resolveRailOverflowCount({ ...open, spare })).toBe(2);
        expect(resolveRailOverflowCount({ ...open, spare, chrome: 0 })).toBe(0);
        expect(
            resolveRailOverflowCount({
                ...open,
                spare: SLOT + 11 + RAIL_OVERFLOW_HYSTERESIS_PX,
            })
        ).toBe(0);
    });
});

describe('splitRailLinks', () => {
    it('keeps the rail order on both sides', () => {
        const links = ['a', 'b', 'c', 'd'];
        expect(splitRailLinks(links, new Set(['b', 'd']))).toEqual({
            shown: ['a', 'c'],
            moved: ['b', 'd'],
        });
    });
});
