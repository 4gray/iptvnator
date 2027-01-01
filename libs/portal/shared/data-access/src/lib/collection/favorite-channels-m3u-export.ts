import { inject, Injectable } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { PlaylistsService } from '@iptvnator/services';
import type { Channel, Playlist } from '@iptvnator/shared/interfaces';
import {
    buildM3uPlaylist,
    type M3uExportEntry,
} from '@iptvnator/shared/m3u-utils';
import {
    createLogger,
    UnifiedCollectionItem,
} from '@iptvnator/portal/shared/util';
import { StreamResolverService } from './stream-resolver.service';

const logger = createLogger('Favorites export');

export interface FavoriteChannelsM3uExport {
    /** The playlist text, `#EXTM3U` header included. */
    readonly text: string;
    readonly exported: number;
    /**
     * Channels the file could not carry: Stalker links are minted per
     * session and expire, and a source can be gone or lack credentials.
     */
    readonly skipped: number;
}

/**
 * Writes live favorites as an M3U playlist, in the order given. M3U entries
 * keep their original block; Xtream entries get the stream URL the app would
 * play. `groupOf` names a group that replaces the original one, such as the
 * favorites folder a channel is filed in.
 */
@Injectable({ providedIn: 'root' })
export class FavoriteChannelsM3uExportService {
    private readonly resolver = inject(StreamResolverService);
    private readonly playlists = inject(PlaylistsService);

    async build(
        items: readonly UnifiedCollectionItem[],
        groupOf: (item: UnifiedCollectionItem) => string | undefined = () =>
            undefined
    ): Promise<FavoriteChannelsM3uExport> {
        const live = items.filter((item) => item.contentType === 'live');
        // Playlist-wide headers, read once per M3U source.
        const sources = new Map<string, Promise<Playlist | undefined>>();
        const sourceOf = (id: string) => {
            if (!sources.has(id))
                sources.set(
                    id,
                    firstValueFrom(this.playlists.getPlaylistById(id)).then(
                        (playlist) => playlist as Playlist | undefined,
                        () => undefined
                    )
                );
            return sources.get(id) as Promise<Playlist | undefined>;
        };
        const entries = await Promise.all(
            live.map((item) => this.entryFor(item, groupOf(item), sourceOf))
        );
        const written = entries.filter(
            (entry): entry is M3uExportEntry => !!entry?.url.trim()
        );
        return {
            text: buildM3uPlaylist(written),
            exported: written.length,
            skipped: live.length - written.length,
        };
    }

    private async entryFor(
        item: UnifiedCollectionItem,
        group: string | undefined,
        sourceOf: (id: string) => Promise<Playlist | undefined>
    ): Promise<M3uExportEntry | null> {
        try {
            if (item.sourceType === 'm3u')
                return await this.m3uEntry(
                    item,
                    group,
                    await sourceOf(item.playlistId)
                );
            if (item.sourceType === 'xtream')
                return await this.xtreamEntry(item, group);
        } catch (error) {
            logger.warn('Skipped a favorite channel', error);
        }
        return null;
    }

    private async m3uEntry(
        item: UnifiedCollectionItem,
        group: string | undefined,
        source: Playlist | undefined
    ): Promise<M3uExportEntry | null> {
        const channel =
            item.m3uChannel ??
            (await this.resolver.resolveM3uPlaybackDetail(item)).channel;
        if (!channel?.url) return null;
        return {
            name: channel.name || item.name,
            url: channel.url,
            raw: channel.raw,
            group: group ?? channel.group?.title,
            tvgId: channel.tvg?.id,
            tvgName: channel.tvg?.name,
            logo: channel.tvg?.logo || item.logo,
            ...playbackHeaders(channel, source),
        };
    }

    private async xtreamEntry(
        item: UnifiedCollectionItem,
        group: string | undefined
    ): Promise<M3uExportEntry | null> {
        const playback = await this.resolver.resolvePlayback(item);
        if (!playback.streamUrl) return null;
        return {
            name: item.name,
            url: playback.streamUrl,
            group: group ?? item.playlistName,
            tvgId: item.epgChannelId ?? undefined,
            tvgName: item.name,
            logo: item.logo,
            userAgent: playback.userAgent,
            referrer: playback.referer,
            origin: playback.origin,
        };
    }
}

/** Headers follow playback: the channel's own, else the playlist's. */
function playbackHeaders(
    channel: Channel,
    source: Playlist | undefined
): Pick<M3uExportEntry, 'userAgent' | 'referrer' | 'origin'> {
    const http = channel.http ?? {};
    return {
        userAgent: http['user-agent']?.trim() || source?.userAgent,
        referrer: http.referrer?.trim() || source?.referrer,
        origin: http.origin?.trim() || source?.origin,
    };
}
