import {
    isLegacyRailChevronBlur,
    RAIL_CHEVRON_BLUR_KILL_SWITCH_KEY,
} from './rail-chevron-blur';

describe('isLegacyRailChevronBlur', () => {
    afterEach(() => localStorage.removeItem(RAIL_CHEVRON_BLUR_KILL_SWITCH_KEY));

    it('keeps the dense fill by default', () => {
        expect(isLegacyRailChevronBlur()).toBe(false);
    });

    it('restores the blur when the switch is set to legacy', () => {
        localStorage.setItem(RAIL_CHEVRON_BLUR_KILL_SWITCH_KEY, 'legacy');
        expect(isLegacyRailChevronBlur()).toBe(true);
    });

    it('falls back to the dense fill when storage throws', () => {
        const spy = jest
            .spyOn(Storage.prototype, 'getItem')
            .mockImplementation(() => {
                throw new Error('blocked');
            });
        expect(isLegacyRailChevronBlur()).toBe(false);
        spy.mockRestore();
    });
});
