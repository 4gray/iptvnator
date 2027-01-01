import {
    liveOverviewViewModes,
    restoreLiveOverviewViewMode,
} from './live-overview-view-mode';

describe('live overview view mode', () => {
    const KEY = 'test-live-overview-view-mode';
    const original = window.matchMedia;
    const setPhone = (phone: boolean) => {
        window.matchMedia = vi.fn(() => ({ matches: phone })) as never;
    };

    afterEach(() => {
        window.matchMedia = original;
        localStorage.removeItem(KEY);
    });

    it('opens in the grid on a wide window and in the list on a phone', () => {
        setPhone(false);
        expect(restoreLiveOverviewViewMode(KEY)).toBe('grid');
        expect(liveOverviewViewModes()).toEqual(['grid', 'list']);

        setPhone(true);
        expect(restoreLiveOverviewViewMode(KEY)).toBe('list');
        expect(liveOverviewViewModes()).toEqual(['list', 'grid']);
    });

    it('keeps the saved choice over the default', () => {
        setPhone(true);
        localStorage.setItem(KEY, 'grid');
        expect(restoreLiveOverviewViewMode(KEY)).toBe('grid');

        setPhone(false);
        localStorage.setItem(KEY, 'list');
        expect(restoreLiveOverviewViewMode(KEY)).toBe('list');
    });

    it('falls back to the default for an unknown value or blocked storage', () => {
        setPhone(false);
        localStorage.setItem(KEY, 'table');
        expect(restoreLiveOverviewViewMode(KEY)).toBe('grid');

        const getItem = vi
            .spyOn(Storage.prototype, 'getItem')
            .mockImplementation(() => {
                throw new Error('blocked');
            });
        setPhone(true);
        expect(restoreLiveOverviewViewMode(KEY)).toBe('list');
        getItem.mockRestore();
    });

    it('uses the wide default where there is no matchMedia', () => {
        window.matchMedia = undefined as never;
        expect(restoreLiveOverviewViewMode(KEY)).toBe('grid');
    });
});
