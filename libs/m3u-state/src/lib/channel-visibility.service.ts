import { computed, inject, Injectable, type Signal } from '@angular/core';
import { Store } from '@ngrx/store';
import { PlaylistsService } from '@iptvnator/services';
import { NotificationService } from '@iptvnator/services/notifications';
import {
    setChannelsHidden,
    type ChannelIdentity,
    type ChannelVisibilityEntry,
    type ChannelVisibilityState,
} from '@iptvnator/shared/interfaces';
import { firstValueFrom } from 'rxjs';
import { PlaylistActions } from './actions';
import { selectPlaylistEntities } from './selectors';

/**
 * The state one source has in the store. An M3U source on the desktop has none
 * until it was opened once: its document is not part of the startup inventory.
 */
export function injectChannelVisibility(
    playlistId: () => string | null | undefined
): Signal<ChannelVisibilityState | undefined> {
    const entities = inject(Store, { optional: true })?.selectSignal?.(
        selectPlaylistEntities
    );
    return computed(() => {
        const id = playlistId();
        return id ? entities?.()?.[id]?.channelVisibility : undefined;
    });
}

/** Writes which live channels each source hides. */
@Injectable({ providedIn: 'root' })
export class ChannelVisibilityService {
    private readonly notifications = inject(NotificationService);
    private readonly playlists = inject(PlaylistsService);
    private readonly store = inject(Store);

    /** Saves an edit, then projects the saved state. Rejects unsaved ones. */
    async update(
        playlistId: string,
        edit: (current: ChannelVisibilityState) => ChannelVisibilityState
    ): Promise<ChannelVisibilityState> {
        const channelVisibility = await firstValueFrom(
            this.playlists.updateChannelVisibility(playlistId, edit)
        );
        this.project(playlistId, channelVisibility);
        return channelVisibility;
    }

    /** Publishes a state that was read from storage or just saved there. */
    project(
        playlistId: string,
        channelVisibility: ChannelVisibilityState
    ): void {
        this.store.dispatch(
            PlaylistActions.channelVisibilitySaved({
                playlistId,
                channelVisibility,
            })
        );
    }

    /** The "Hide channel" action of a channel row, with Undo. */
    hideChannel(playlistId: string, channel: ChannelIdentity): Promise<void> {
        return this.setChannelHidden(playlistId, channel, true);
    }

    /**
     * Hides a channel or shows it again, with Undo in the toast. Undo puts
     * back the decision the channel had, or none: a channel only a rule hid
     * is left to that rule again.
     */
    async setChannelHidden(
        playlistId: string,
        channel: ChannelIdentity,
        hidden: boolean
    ): Promise<void> {
        let previous: ChannelVisibilityEntry | undefined;
        try {
            await this.update(playlistId, (state) => {
                previous = state.entries[channel.key];
                return setChannelsHidden(state, [channel], hidden, Date.now());
            });
        } catch {
            this.notifications.error('CHANNEL_VISIBILITY.SAVE_FAILED');
            return;
        }
        const undo = () =>
            this.update(playlistId, (state) => {
                const entries = { ...state.entries };
                if (previous) entries[channel.key] = previous;
                else delete entries[channel.key];
                return { ...state, entries };
            });
        this.notifications.info(
            hidden
                ? 'CHANNEL_VISIBILITY.CHANNEL_HIDDEN'
                : 'CHANNEL_VISIBILITY.CHANNEL_SHOWN',
            { name: channel.name },
            {
                action: {
                    labelKey: 'PORTALS.MULTI_SOURCE.UNDO',
                    run: () =>
                        void undo().catch(() =>
                            this.notifications.error(
                                'CHANNEL_VISIBILITY.SAVE_FAILED'
                            )
                        ),
                },
            }
        );
    }
}
