import { computed, inject, signal, type Signal } from '@angular/core';
import type { ResolvedPortalPlayback } from '@iptvnator/shared/interfaces';
import { resumeFromMiniPlayer } from '@iptvnator/ui/playback/mini-player';
import {
    STALKER_SERIES_RESUME_TARGET,
    type StalkerSeriesResumeTarget,
} from './stalker-series-resume';

/** The episode the mini player plays, as a resume target of its series. */
export function miniPlayerSeriesResumeTarget(
    playing: ResolvedPortalPlayback | null,
    positionSeconds: number,
    request: number
): StalkerSeriesResumeTarget | null {
    const info = playing?.contentInfo;
    if (info?.contentType !== 'episode') return null;
    const seriesXtreamId = Number(info.seriesXtreamId);
    const contentXtreamId = Number(info.contentXtreamId);
    if (!Number.isFinite(seriesXtreamId) || !Number.isFinite(contentXtreamId))
        return null;
    const identity = info.activityIdentity;
    const miniPlayer =
        identity?.provider === 'stalker' && identity.kind === 'episode'
            ? {
                  playlistId: info.playlistId,
                  identity,
                  positionSeconds,
                  request,
              }
            : undefined;
    return {
        miniPlayer,
        seriesXtreamId,
        contentXtreamId,
        seasonNumber: Number(info.seasonNumber ?? 0),
        episodeNumber: Number(info.episodeNumber ?? 0),
    };
}

/** The running episode takes precedence over a previous dashboard handoff. */
export function injectStalkerSeriesResumeTarget(): Signal<StalkerSeriesResumeTarget | null> {
    const handoff = inject(STALKER_SERIES_RESUME_TARGET);
    const fromMiniPlayer = signal<StalkerSeriesResumeTarget | null>(null);
    let request = 0;
    resumeFromMiniPlayer(
        (playing) => playing.contentInfo?.contentType === 'episode',
        (playing, position) =>
            fromMiniPlayer.set(
                miniPlayerSeriesResumeTarget(playing, position, ++request)
            )
    );
    return computed(() => fromMiniPlayer() ?? handoff());
}
