import { inject, Injectable } from '@angular/core';
import {
    resolveStalkerArtwork,
    stalkerArtworkCandidates,
} from '@iptvnator/portal/stalker/client';
import { StalkerSecondStreamService } from '@iptvnator/portal/stalker/data-access';
import { PlaylistsService } from '@iptvnator/services';
import type {
    ResolvedPortalPlayback,
    VodSourceCandidate,
} from '@iptvnator/shared/interfaces';
import { firstValueFrom } from 'rxjs';

/**
 * Builds the stream of a Stalker copy: the portal hands out a link on request
 * (`create_link`), bound to its own session, so nothing is asked before the
 * user plays or checks the copy.
 */
@Injectable({ providedIn: 'root' })
export class StalkerVodSourceService {
    private readonly playlists = inject(PlaylistsService);
    private readonly streams = inject(StalkerSecondStreamService);

    /** Null when the source is gone; throws what the portal answered. */
    async resolve(
        candidate: VodSourceCandidate,
        options: { startTime?: number; isCurrent?: () => boolean }
    ): Promise<ResolvedPortalPlayback | null> {
        const { stalker, playlistId, contentId } = candidate;
        const playlist = await firstValueFrom(
            this.playlists.getPlaylistById(playlistId)
        );
        const portalUrl = playlist?.portalUrl ?? playlist?.url;
        if (
            !stalker ||
            !playlist?.macAddress ||
            !portalUrl ||
            options.isCurrent?.() === false
        ) {
            return null;
        }

        const playback = await this.streams.resolve(
            { ...playlist, portalUrl },
            {
                uid: candidate.id,
                name: candidate.rawTitle,
                contentType: 'movie',
                sourceType: 'stalker',
                playlistId,
                playlistName: candidate.playlistName,
                posterUrl:
                    resolveStalkerArtwork(
                        portalUrl,
                        ...stalkerArtworkCandidates(stalker.item)
                    ) ?? null,
                stalkerId: stalker.providerId,
                categoryId: stalker.categoryId ?? undefined,
                stalkerItem: {
                    ...stalker.item,
                    id: stalker.providerId,
                    favoriteContentType: 'vod',
                },
            }
        );
        return {
            ...playback,
            startTime: options.startTime,
            contentInfo: {
                playlistId,
                contentXtreamId: contentId,
                contentType: 'vod',
            },
        };
    }
}
