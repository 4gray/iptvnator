import { inject, Injectable, Injector } from '@angular/core';
import { Store } from '@ngrx/store';
import { firstValueFrom } from 'rxjs';
import { selectPlaylistEntities } from '@iptvnator/m3u-state';
import { UnifiedCollectionItem } from '@iptvnator/portal/shared/util';
import { PlaylistStorageBackend } from '@iptvnator/services';
import { Channel, Playlist } from '@iptvnator/shared/interfaces';

/** What the playback of one M3U row needs from its playlist. */
export interface M3uRowSource {
    readonly channel: Channel;
    readonly playlist?: Pick<Playlist, 'userAgent' | 'referrer' | 'origin'>;
}

/**
 * Temporary rollback kill switch: set
 * `localStorage['iptvnator.m3uRowSource'] = 'off'` to read the whole
 * playlist for every started Favorites or Recently viewed channel, as
 * before. Scheduled for removal within two releases.
 */
export const M3U_ROW_SOURCE_KILL_SWITCH_KEY = 'iptvnator.m3uRowSource';

function isM3uRowSourceEnabled(): boolean {
    try {
        return (
            globalThis.localStorage?.getItem(M3U_ROW_SOURCE_KILL_SWITCH_KEY) !==
            'off'
        );
    } catch {
        return true;
    }
}

/** The `m3uUpdateDate` of rows built from this stored playlist. */
export function m3uRowUpdateDate(
    playlist: Pick<Playlist, 'updateDate'> | undefined
): number | null {
    return playlist?.updateDate ?? null;
}

/**
 * Answers from a collection row what a read of its whole playlist would:
 * the channel, plus the playlist's request headers from the store. Only
 * while the playlist still carries the date the row was built from, and only
 * on the desktop's own database: a browser or shared source can be refreshed
 * by another tab or device before this store hears of it.
 */
@Injectable({ providedIn: 'root' })
export class M3uRowSourceService {
    private readonly injector = inject(Injector);

    /** `null` means: read the playlist. */
    async current(item: UnifiedCollectionItem): Promise<M3uRowSource | null> {
        const { m3uChannel: channel, m3uUpdateDate } = item;
        if (
            !channel ||
            m3uUpdateDate === undefined ||
            !isM3uRowSourceEnabled() ||
            this.injector.get(PlaylistStorageBackend).kind() !== 'electron'
        ) {
            return null;
        }
        const playlist = (
            await firstValueFrom(
                this.injector.get(Store).select(selectPlaylistEntities)
            )
        )[item.playlistId];
        return playlist && m3uRowUpdateDate(playlist) === m3uUpdateDate
            ? { channel, playlist }
            : null;
    }
}
