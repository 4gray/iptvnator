import { isCategorySkeletonVisible } from './workspace-context-panel-loading.utils';

describe('isCategorySkeletonVisible', () => {
    const loading = {
        active: true,
        loading: true,
        blocked: false,
        categoryCount: 0,
    };

    it('shows the skeleton while the first categories load', () => {
        expect(isCategorySkeletonVisible(loading)).toBe(true);
    });

    it('ends the skeleton once the portal is blocked', () => {
        // The store keeps its loading flag set when the status check blocks
        // initialization; the content gate shows the error meanwhile.
        expect(isCategorySkeletonVisible({ ...loading, blocked: true })).toBe(
            false
        );
    });

    it('keeps categories on screen during a reload', () => {
        expect(
            isCategorySkeletonVisible({ ...loading, categoryCount: 3 })
        ).toBe(false);
    });

    it('stays off for another provider or once loading ends', () => {
        expect(isCategorySkeletonVisible({ ...loading, active: false })).toBe(
            false
        );
        expect(isCategorySkeletonVisible({ ...loading, loading: false })).toBe(
            false
        );
    });
});
