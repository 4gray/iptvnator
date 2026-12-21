import type { XtreamSerieEpisode } from '@iptvnator/shared/interfaces';
import { inlineSeriesEpisodeState } from '@iptvnator/ui/playback';
import { resumeFromMiniPlayer } from '@iptvnator/ui/playback/mini-player';

interface SeriesMiniPlayerResume {
    /** The stored positions of this series are in hand. */
    readonly loaded: () => boolean;
    readonly quickStart: () => {
        readonly episode: XtreamSerieEpisode;
        readonly disabled?: boolean;
    } | null;
    readonly episodes: () =>
        Record<string, XtreamSerieEpisode[]> | null | undefined;
    readonly playEpisode: (episode: XtreamSerieEpisode) => void;
}

/**
 * Back from the mini player on a series page: plays the very episode the
 * window was playing. The series' own Continue could pick another one (a
 * special is not in its order, and an almost finished episode counts as
 * watched), so it is only the fallback. Call in an injection context.
 */
export function resumeEpisodeFromMiniPlayer(
    host: SeriesMiniPlayerResume
): void {
    resumeFromMiniPlayer(
        () => host.loaded() && host.quickStart() !== null,
        (playing) => {
            const quickStart = host.quickStart();
            const episode =
                inlineSeriesEpisodeState(playing, host.episodes() ?? undefined)
                    ?.episode ??
                (quickStart && !quickStart.disabled
                    ? quickStart.episode
                    : null);
            if (episode) host.playEpisode(episode);
        }
    );
}
