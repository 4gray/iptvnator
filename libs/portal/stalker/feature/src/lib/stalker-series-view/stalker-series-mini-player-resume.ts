import { computed, inject, signal, type Signal } from '@angular/core';
import type { SeriesResumeTarget } from '@iptvnator/portal/shared/util';
import type { ResolvedPortalPlayback } from '@iptvnator/shared/interfaces';
import { resumeFromMiniPlayer } from '@iptvnator/ui/playback/mini-player';
import { STALKER_SERIES_RESUME_TARGET } from './stalker-series-resume';

/** The episode the mini player plays, as a resume target of its series. */
export function miniPlayerSeriesResumeTarget(
    playing: ResolvedPortalPlayback | null
): SeriesResumeTarget | null {
    const info = playing?.contentInfo;
    if (info?.contentType !== 'episode') return null;
    const seriesXtreamId = Number(info.seriesXtreamId);
    const contentXtreamId = Number(info.contentXtreamId);
    if (!Number.isFinite(seriesXtreamId) || !Number.isFinite(contentXtreamId))
        return null;
    return {
        seriesXtreamId,
        contentXtreamId,
        seasonNumber: Number(info.seasonNumber ?? 0),
        episodeNumber: Number(info.episodeNumber ?? 0),
    };
}

/**
 * The one-shot "resume this episode" target of a Stalker series view: the
 * host's handoff (dashboard, Continue watching), or the episode the mini
 * player was playing when the user came back to the page from it. Both take
 * the same path: positions load, a lazy season hydrates, the episode starts
 * at its saved second. Call in an injection context.
 */
export function injectStalkerSeriesResumeTarget(): Signal<SeriesResumeTarget | null> {
    const handoff = inject(STALKER_SERIES_RESUME_TARGET);
    const fromMiniPlayer = signal<SeriesResumeTarget | null>(null);
    resumeFromMiniPlayer(
        () => true,
        (playing) => fromMiniPlayer.set(miniPlayerSeriesResumeTarget(playing))
    );
    return computed(() => fromMiniPlayer() ?? handoff());
}
