import {
    currentPersonalNavigationState,
    ownPersonalNavigationState,
} from '@iptvnator/services/profiles';

/** Watched pagination belongs to this lazy route, not every collection view. */
export function readWatchedPage(): number {
    const state = currentPersonalNavigationState(
        history.state?.watchedHistory
    ) as { page?: number } | null;
    const page = state?.page;
    return typeof page === 'number' && Number.isSafeInteger(page) && page > 0
        ? page
        : 1;
}

export function saveWatchedPage(page: number): void {
    history.replaceState(
        {
            ...history.state,
            watchedHistory: ownPersonalNavigationState({ page }),
        },
        document.title
    );
}
