import {
    PHONE_VIEWPORT_QUERY,
    viewportMediaQuery,
} from '@iptvnator/ui/breakpoints';

export type LiveOverviewViewMode = 'grid' | 'list';

function isPhoneViewport(): boolean {
    return viewportMediaQuery(PHONE_VIEWPORT_QUERY)?.matches ?? false;
}

/**
 * The view an "All channels" overview opens in: the saved choice, else the
 * list on a phone, where a grid shows two logos a row and no programme, and
 * the grid elsewhere.
 */
export function restoreLiveOverviewViewMode(
    storageKey: string
): LiveOverviewViewMode {
    try {
        const saved = localStorage.getItem(storageKey);
        if (saved === 'grid' || saved === 'list') return saved;
    } catch {
        // Storage may be unavailable; the default applies.
    }
    return isPhoneViewport() ? 'list' : 'grid';
}

/** The toggle's order: the view the overview opens in comes first. */
export function liveOverviewViewModes(): readonly LiveOverviewViewMode[] {
    return isPhoneViewport() ? ['list', 'grid'] : ['grid', 'list'];
}

/** Icon and label of each view, for the toggle. */
export const LIVE_OVERVIEW_VIEW_MODE_UI: Readonly<
    Record<LiveOverviewViewMode, { icon: string; labelKey: string }>
> = {
    grid: { icon: 'grid_view', labelKey: 'PORTALS.GRID_VIEW' },
    list: { icon: 'view_list', labelKey: 'PORTALS.LIST_VIEW' },
};
