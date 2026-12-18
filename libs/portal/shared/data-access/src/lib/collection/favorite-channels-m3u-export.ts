import { inject, Injectable } from '@angular/core';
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

    async build(
        items: readonly UnifiedCollectionItem[],
        groupOf: (item: UnifiedCollectionItem) => string | undefined = () =>
            undefined
    ): Promise<FavoriteChannelsM3uExport> {
        const live = items.filter((item) => item.contentType === 'live');
        const entries = await Promise.all(
            live.map((item) => this.entryFor(item, groupOf(item)))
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
        group: string | undefined
    ): Promise<M3uExportEntry | null> {
        try {
            if (item.sourceType === 'm3u') return this.m3uEntry(item, group);
            if (item.sourceType === 'xtream')
                return await this.xtreamEntry(item, group);
        } catch (error) {
            logger.warn('Skipped a favorite channel', error);
        }
        return null;
    }

    private async m3uEntry(
        item: UnifiedCollectionItem,
        group: string | undefined
    ): Promise<M3uExportEntry | null> {
        const channel =
            item.m3uChannel ??
            (await this.resolver.resolveM3uPlaybackDetail(item)).channel;
        const url = channel?.url ?? item.streamUrl;
        if (!url) return null;
        return {
            name: channel?.name ?? item.name,
            url,
            raw: channel?.raw,
            group: group ?? channel?.group?.title,
            tvgId: channel?.tvg?.id,
            tvgName: channel?.tvg?.name,
            logo: channel?.tvg?.logo ?? item.logo,
            userAgent: channel?.http?.['user-agent'],
            referrer: channel?.http?.referrer,
            origin: channel?.http?.origin,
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
