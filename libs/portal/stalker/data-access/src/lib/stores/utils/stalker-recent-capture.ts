import type { Store } from '@ngrx/store';
import type { PlaybackHistoryGate } from '@iptvnator/playback/data-access';
import type { PlaylistsService } from '@iptvnator/services';
import { captureHistoryOwner } from '@iptvnator/services/history-events';
import { ProfileStateUnavailableError } from '@iptvnator/services/profiles';
import { sourceConnection } from '@iptvnator/services/source-sync/connection';
import type { StalkerPortalItem } from '@iptvnator/shared/interfaces';
import type {
    StalkerPlayerFeatureStoreContract,
    StalkerRecentlyViewedItem,
} from '../stalker-store.contracts';
import {
    buildStalkerRecentlyViewedPayload,
    dispatchStalkerPlaylistMetaUpdate,
} from './stalker-collection-persistence.utils';

interface StalkerRecentCaptureDeps {
    readonly store: Pick<
        StalkerPlayerFeatureStoreContract,
        'currentPlaylist' | 'selectedContentType'
    >;
    readonly playlists: PlaylistsService;
    readonly ngrxStore: Store;
    readonly historyGate: PlaybackHistoryGate;
    readonly logError: (message: string, error: unknown) => void;
}

/**
 * Records what was watched once its stream has really played. Source ownership
 * is captured before link resolution can outlive a portal edit or switch.
 */
export function createStalkerRecentCapture({
    store,
    playlists,
    ngrxStore,
    historyGate,
    logError,
}: StalkerRecentCaptureDeps) {
    const persistRecentlyViewed = (
        playlistId: string,
        recentItem: StalkerRecentlyViewedItem
    ): void => {
        playlists.addPortalRecentlyViewed(playlistId, recentItem).subscribe({
            next: (updatedPlaylist) => {
                dispatchStalkerPlaylistMetaUpdate(
                    ngrxStore,
                    playlistId,
                    { recentlyViewed: updatedPlaylist?.recentlyViewed },
                    false
                );
            },
            error: (error) => {
                if (!(error instanceof ProfileStateUnavailableError)) {
                    logError('Failed to record playback history', error);
                }
            },
        });
    };

    return () => {
        const playlistId = store.currentPlaylist()?._id;
        const contentType = store.selectedContentType();
        const current = captureHistoryOwner(
            sourceConnection()?.instanceId,
            playlistId ?? '',
            () => sourceConnection()?.instanceId
        );
        return (
            streamUrl: string,
            item: StalkerPortalItem | null | undefined,
            cmd?: string,
            cover?: string,
            title?: string
        ): void => {
            if (!item || !playlistId || !current()) return;
            const recentItem = buildStalkerRecentlyViewedPayload(
                { ...item, cmd, cover, title },
                contentType
            );
            historyGate.defer(
                { sourceId: playlistId, streamUrls: [streamUrl] },
                () =>
                    persistRecentlyViewed(playlistId, {
                        ...recentItem,
                        added_at: Date.now(),
                    })
            );
        };
    };
}
