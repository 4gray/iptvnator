import { Directive, computed, inject, input } from '@angular/core';
import { onlineSkipEpisode } from '@iptvnator/shared/interfaces';
import { PLAYER_SKIP_EPISODE } from '../player-controls';
import type { SeriesEpisodeMetadata } from './series-playback-navigation';

/**
 * Tells the player inside `app-portal-inline-player` which series episode
 * it shows, so the "Skip intro" button can look its intro times up online
 * once the viewer has agreed (see `injectOnlineSkipSegments`). A series host
 * that knows the TMDB id binds `[seriesTmdbId]`; the season and episode
 * come from the `[episodeMetadata]` it already passes to the player.
 */
@Directive({
    selector: 'app-portal-inline-player[seriesTmdbId]',
    providers: [
        {
            provide: PLAYER_SKIP_EPISODE,
            useFactory: () => inject(PortalInlineSkipEpisodeDirective).episode,
        },
    ],
})
export class PortalInlineSkipEpisodeDirective {
    /** The series' TMDB id when the host has a match; null otherwise. */
    readonly seriesTmdbId = input<string | number | null>(null);
    readonly episodeMetadata = input<SeriesEpisodeMetadata | null>(null);

    readonly episode = computed(() => {
        const metadata = this.episodeMetadata();
        // An unknown season carries a made-up number: asking with it would
        // fetch the times of some other episode.
        return metadata?.seasonUnknown
            ? null
            : onlineSkipEpisode(
                  this.seriesTmdbId(),
                  metadata?.seasonNumber,
                  metadata?.episodeNumber
              );
    });
}
