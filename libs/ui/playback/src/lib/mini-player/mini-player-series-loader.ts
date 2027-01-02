import type { EnvironmentInjector } from '@angular/core';
import type { MiniPlayerNextEpisode } from './mini-player-session';

/** The shared lazy resolver, for players without a series page. */
export async function loadSeriesNextEpisode(
    injector: EnvironmentInjector
): Promise<MiniPlayerNextEpisode> {
    return injector.get(
        (await import('./mini-player-next-episode.service'))
            .MiniPlayerNextEpisodeService
    );
}
