import { inject, Injectable } from '@angular/core';
import { StreamResolverService } from '@iptvnator/portal/shared/data-access';
import type { UnifiedCollectionItem } from '@iptvnator/portal/shared/util';
import {
    DatabaseService,
    ParentalLockService,
    PlaylistsService,
    SettingsStore,
} from '@iptvnator/services';
import {
    VideoPlayer,
    type Channel,
    type ResolvedPortalPlayback,
} from '@iptvnator/shared/interfaces';
import { isDashChannel } from '@iptvnator/shared/m3u-utils';
import { firstValueFrom } from 'rxjs';

/** A live channel of an M3U or Xtream source, by the id its source uses. */
export interface PreviewChannel {
    readonly playlistId: string;
    readonly itemId: string;
    readonly name: string;
}

export interface PreviewStream {
    readonly playback: ResolvedPortalPlayback;
    readonly player: VideoPlayer | null;
}

/**
 * The stream of one channel, without its page. Only the row that is asked
 * for is read: loading a source's whole channel list, as the multiview
 * picker does, would make every switch wait.
 */
@Injectable({ providedIn: 'root' })
export class MiniPlayerChannelService {
    private readonly playlists = inject(PlaylistsService);
    private readonly resolver = inject(StreamResolverService);
    private readonly database = inject(DatabaseService);
    private readonly locks = inject(ParentalLockService);
    private readonly settings = inject(SettingsStore);

    /** Null when the channel is gone, locked or of a source without one. */
    async resolve(channel: PreviewChannel): Promise<PreviewStream | null> {
        const lockVersion = this.locks.version();
        if (this.locks.withholdsEverything()) return null;
        const playlist = await firstValueFrom(
            this.playlists.getPlaylistById(channel.playlistId)
        );
        if (!playlist || playlist.macAddress) return null;
        const base = {
            uid: `preview::${channel.playlistId}::${channel.itemId}`,
            name: channel.name,
            contentType: 'live' as const,
            playlistId: channel.playlistId,
            playlistName: playlist.title ?? '',
        };
        let item: UnifiedCollectionItem;
        let player: VideoPlayer | null = null;
        if (playlist.serverUrl) {
            // The id may come from a dialog opened before the lock was on.
            if (
                this.locks.active() &&
                !(await this.database.getContentByXtreamId(
                    Number(channel.itemId),
                    channel.playlistId,
                    'live',
                    undefined,
                    undefined,
                    true
                ))
            )
                return null;
            item = {
                ...base,
                sourceType: 'xtream',
                xtreamId: Number(channel.itemId),
            };
        } else {
            const rows =
                (playlist as unknown as { playlist?: { items?: Channel[] } })
                    .playlist?.items ?? [];
            const row = rows.find((entry) => entry.id === channel.itemId);
            const group = row?.group?.title ?? '';
            if (!row || this.locks.isM3uGroupLocked(playlist._id, group))
                return null;
            if (isDashChannel(row)) player = this.dashPlayer();
            item = {
                ...base,
                sourceType: 'm3u',
                channelId: row.id,
                streamUrl: row.url,
                m3uChannel: row,
                // Lets the resolver play this row without a second read.
                m3uUpdateDate: playlist.updateDate ?? null,
            };
        }
        const playback = await this.resolver.resolvePlayback(item);
        // The list that offered the channel was made for the old lock state.
        if (!playback.streamUrl || lockVersion !== this.locks.version())
            return null;
        return { playback, player };
    }

    /** The same choice as the M3U page: only these two engines play DASH. */
    private dashPlayer(): VideoPlayer {
        return this.settings.player() === VideoPlayer.ArtPlayer
            ? VideoPlayer.ArtPlayer
            : VideoPlayer.Html5Player;
    }
}
