import { inject, Injectable } from '@angular/core';
import {
    getOpenCollectionDetailItemState,
    getOpenStalkerItemState,
    type UnifiedCollectionItem,
} from '@iptvnator/portal/shared/util';
import { PlaylistsService } from '@iptvnator/services';
import type { PlayerContentInfo } from '@iptvnator/shared/interfaces';
import {
    playbackForReturn,
    type MiniPlayerPlayback,
    type MiniPlayerNextEpisode,
    type SeriesNavigationContext,
    type SeriesNeighborAvailability,
} from './mini-player-session';
import { firstValueFrom } from 'rxjs';
import {
    SecondStreamVodService,
    type SecondStreamEpisode,
} from '@iptvnator/portal/shared/data-access';

/**
 * The episode after the one the mini player plays. The window has no series
 * page behind it, so the series is read again through the same page-free
 * services a multiview window uses: the episode list in its own order, the
 * saved position of the next one, a fresh link.
 */
@Injectable({ providedIn: 'root' })
export class MiniPlayerNextEpisodeService implements MiniPlayerNextEpisode {
    private readonly vod = inject(SecondStreamVodService);
    private readonly playlists = inject(PlaylistsService);

    async availability(
        session: SeriesNavigationContext,
        signal: AbortSignal
    ): Promise<SeriesNeighborAvailability> {
        const loaded = await this.loadEpisodes(session, signal);
        if (!loaded) return { canPrevious: false, canNext: false };
        const { episodes, info } = loaded;
        const next = episodeAfter(episodes, info);
        const previous = episodeBefore(episodes, info);
        return {
            canPrevious: !!previous,
            canNext: !!next,
            ...(next?.episode.title
                ? { nextTitle: next.episode.title.slice(0, 200) }
                : {}),
        };
    }

    private async loadEpisodes(
        session: SeriesNavigationContext,
        signal: AbortSignal
    ) {
        const info = playbackForReturn(session)?.contentInfo;
        if (info?.contentType !== 'episode') return null;
        const series = await this.series(session, info);
        signal.throwIfAborted();
        if (!series) return null;
        const episodes = await this.vod.episodes(series, signal);
        signal.throwIfAborted();
        return { info, series, episodes };
    }

    async next(
        session: SeriesNavigationContext,
        signal: AbortSignal,
        direction: 1 | -1 = 1
    ): Promise<MiniPlayerPlayback | null> {
        const loaded = await this.loadEpisodes(session, signal);
        if (!loaded) return null;
        const { info, series, episodes } = loaded;
        const following =
            direction === 1
                ? episodeAfter(episodes, info)
                : episodeBefore(episodes, info);
        if (!following) return null;
        const { playback } = await this.vod.resolveEpisode(series, following);
        signal.throwIfAborted();
        // Multiview omits contentInfo when a Stalker series has no numeric
        // ID. The window still needs the next row's identity to return to it.
        const { episode, season } = following;
        const identity = episode.activityIdentity;
        if (
            playback.contentInfo ||
            series.sourceType !== 'stalker' ||
            identity?.provider !== 'stalker' ||
            identity.kind !== 'episode'
        )
            return playback;
        return {
            ...playback,
            returnInfo: {
                playlistId: series.playlistId,
                contentType: 'episode',
                seriesXtreamId: info.seriesXtreamId ?? 0,
                contentXtreamId: Number(episode.id),
                seasonNumber: season,
                episodeNumber: episode.episode_num,
                activityIdentity: identity,
            },
        };
    }

    /** The series of the playing episode, as the page-free services take it. */
    private async series(
        session: SeriesNavigationContext,
        info: PlayerContentInfo
    ): Promise<UnifiedCollectionItem | null> {
        // Favorites and Recently viewed keep the very item in their entry. A
        // Stalker show can be listed there as a movie (embedded episodes).
        const saved = getOpenCollectionDetailItemState(
            session.returnState
        )?.item;
        if (saved && saved.contentType !== 'live') {
            // Older Favorites rows can carry only stream_id. The detail
            // maps the embedded season using the normalized catalog ID.
            const row = saved.stalkerItem;
            if (
                saved.sourceType === 'stalker' &&
                saved.stalkerId != null &&
                row &&
                typeof row === 'object' &&
                !('id' in row && row.id != null)
            ) {
                return {
                    ...saved,
                    stalkerItem: { ...row, id: saved.stalkerId },
                };
            }
            return saved;
        }
        const playlist = await firstValueFrom(
            this.playlists.getPlaylistById(info.playlistId)
        );
        if (!playlist) return null;
        const base = {
            uid: `mini-player::${info.playlistId}::${info.seriesXtreamId}`,
            name: session.playback.title,
            contentType: 'series' as const,
            playlistId: info.playlistId,
            playlistName: playlist.title ?? '',
            posterUrl: session.playback.thumbnail ?? null,
        };
        if (playlist.macAddress) {
            // A Stalker series is only known by the row its page showed.
            const row = getOpenStalkerItemState(session.returnState);
            if (!row) return null;
            const section = /\/stalker\/[^/]+\/series(\/|$)/.test(
                session.returnUrl
            )
                ? 'series'
                : 'vod';
            return {
                ...base,
                sourceType: 'stalker',
                stalkerId: row['id'] as string | number,
                categoryId: row['category_id'] as string | number | undefined,
                stalkerItem: { ...row, favoriteContentType: section },
            } as UnifiedCollectionItem;
        }
        if (!info.seriesXtreamId) return null;
        // The category is part of the page's address. The access check needs
        // it: with parental lock on, a series of unknown category is refused
        // as soon as any series category is locked.
        const category = /\/xtreams\/[^/]+\/series\/(\d+)\/\d+/.exec(
            session.returnUrl
        )?.[1];
        return {
            ...base,
            sourceType: 'xtream',
            xtreamId: info.seriesXtreamId,
            ...(category ? { categoryId: Number(category) } : {}),
        };
    }
}

/**
 * Stalker tracking IDs can differ between the page and the list, or repeat
 * across seasons. Prefer the portal identity when the page supplied one.
 */
export function episodeAfter(
    episodes: readonly SecondStreamEpisode[],
    info: PlayerContentInfo
): SecondStreamEpisode | null {
    return episodeNeighbor(episodes, info, 1);
}

export function episodeBefore(
    episodes: readonly SecondStreamEpisode[],
    info: PlayerContentInfo
): SecondStreamEpisode | null {
    return episodeNeighbor(episodes, info, -1);
}

function episodeNeighbor(
    episodes: readonly SecondStreamEpisode[],
    info: PlayerContentInfo,
    direction: 1 | -1
): SecondStreamEpisode | null {
    const playing = info.activityIdentity;
    if (playing?.provider === 'stalker' && playing.kind === 'episode') {
        const index = episodes.findIndex(
            ({ episode: { activityIdentity: row } }) =>
                row?.provider === 'stalker' &&
                row.kind === 'episode' &&
                row.seriesId === playing.seriesId &&
                row.mode === playing.mode &&
                row.seasonKey === playing.seasonKey &&
                row.id === playing.id &&
                row.episodeNumber === playing.episodeNumber
        );
        return index < 0 ? null : (episodes[index + direction] ?? null);
    }
    let index = episodes.findIndex(
        (row) => Number(row.episode.id) === info.contentXtreamId
    );
    if (index < 0 && info.episodeNumber != null) {
        index = episodes.findIndex(
            (row) =>
                row.season === (info.seasonNumber ?? row.season) &&
                Number(row.episode.episode_num) === info.episodeNumber
        );
    }
    return index < 0 ? null : (episodes[index + direction] ?? null);
}
