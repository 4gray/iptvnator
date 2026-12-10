export interface CategorySkeletonState {
    /** The panel is showing this provider's categories. */
    readonly active: boolean;
    readonly loading: boolean;
    /** The content gate shows an error view instead of the route. */
    readonly blocked: boolean;
    readonly categoryCount: number;
}

/**
 * The category skeleton promises rows that are about to arrive. A blocked
 * portal leaves the store's loading flag set while its error view is on
 * screen, so the flag alone would keep the skeleton up for good.
 */
export function isCategorySkeletonVisible(
    state: CategorySkeletonState
): boolean {
    return (
        state.active &&
        state.loading &&
        !state.blocked &&
        state.categoryCount === 0
    );
}
