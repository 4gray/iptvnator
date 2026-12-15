const EPISODE_VIEW_MODE_KEY = 'iptvnator_episode_view_mode';

export type EpisodeViewMode = 'grid' | 'list';

/** The viewer's saved list/grid choice for episodes; list by default. */
export function readSavedEpisodeViewMode(): EpisodeViewMode {
    try {
        return localStorage.getItem(EPISODE_VIEW_MODE_KEY) === 'grid'
            ? 'grid'
            : 'list';
    } catch {
        return 'list';
    }
}

/** One choice for every episode list: portal series and offline downloads. */
export function saveEpisodeViewMode(mode: EpisodeViewMode): void {
    try {
        localStorage.setItem(EPISODE_VIEW_MODE_KEY, mode);
    } catch {
        // Storage unavailable: the choice lasts for this view only.
    }
}
