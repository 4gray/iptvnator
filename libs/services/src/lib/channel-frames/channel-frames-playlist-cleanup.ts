import { inject, type Provider } from '@angular/core';
import { PLAYLIST_DELETE_CLEANUP } from '../playlist-delete-cleanup.token';
import { ChannelFramesService } from './channel-frames.service';
import { createLogger } from '@iptvnator/shared/logging';

const logger = createLogger('Channel frames');

/** A deleted source takes its channels' cover frames with it. */
export function provideChannelFramesPlaylistCleanup(): Provider {
    return {
        provide: PLAYLIST_DELETE_CLEANUP,
        multi: true,
        useFactory: () => {
            const frames = inject(ChannelFramesService);
            return async (playlistId: string) => {
                try {
                    await frames.removePlaylist(playlistId);
                } catch (error) {
                    // Frames are a cache: a failure must not block the delete.
                    logger.warn('Cleanup failed', error);
                }
            };
        },
    };
}
