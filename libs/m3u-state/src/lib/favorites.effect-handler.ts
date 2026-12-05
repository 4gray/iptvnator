import type { PlaylistsService } from '@iptvnator/services';
import type { FavoriteChannelMembershipEvents } from '@iptvnator/services/favorites-events';
import type { NotificationService } from '@iptvnator/services/notifications';
import type { Playlist, Channel } from '@iptvnator/shared/interfaces';
import { firstValueFrom } from 'rxjs';

export type FavoriteEdit = { playlistId: string } & (
    { channel: Channel; added: boolean } | { channelIds: string[] }
);

/** Persist an edit and publish feedback only for the profile that started it. */
export async function persistFavoriteEdit(
    service: Pick<PlaylistsService, 'transformPlaylistFavorites'>,
    notifications: Pick<NotificationService, 'success' | 'error'>,
    membership: Pick<FavoriteChannelMembershipEvents, 'notify'>,
    edit: FavoriteEdit,
    requireOwner: () => void
): Promise<Playlist> {
    requireOwner();
    const playlist = await firstValueFrom(
        service.transformPlaylistFavorites(edit.playlistId, (current) => {
            if ('channelIds' in edit)
                return reorderFavorites(current, edit.channelIds);
            const others = current.filter(
                (favorite) =>
                    favorite !== edit.channel.url &&
                    favorite !== edit.channel.id
            );
            return edit.added ? [...others, edit.channel.url] : others;
        })
    );
    requireOwner();
    if ('channel' in edit) {
        membership.notify({
            sourceType: 'm3u',
            playlistId: edit.playlistId,
            streamUrl: edit.channel.url,
        });
        notifications.success('CHANNELS.FAVORITES_UPDATED');
    }
    return playlist;
}

/** Preserve concurrent additions and removals while applying a requested order. */
export function reorderFavorites<T>(
    current: readonly T[],
    order: readonly T[]
): T[] {
    const present = new Set(current);
    const ordered = order.filter((id) => present.has(id));
    const placed = new Set(ordered);
    return [...ordered, ...current.filter((id) => !placed.has(id))];
}
