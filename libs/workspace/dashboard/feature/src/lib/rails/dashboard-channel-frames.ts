import { inject } from '@angular/core';
import {
    injectChannelFrame,
    ParentalLockService,
    type ShownChannelFrame,
} from '@iptvnator/services';
import type { PortalActivityItem } from '@iptvnator/shared/interfaces';

export { formatChannelFrameAge } from '@iptvnator/services';
/** A watched channel's cover frame, as the dashboard shows it. */
export type DashboardChannelFrame = ShownChannelFrame;

/**
 * Reads the stored frames for live dashboard items (see the player's
 * `startChannelFrameCapture`). Reactive: call it inside a computed so a
 * frame saved or cleared while the dashboard is open shows up at once.
 *
 * Recent and favourite rows are not filtered by the parental lock yet, so a
 * channel of a locked category gets no frame while the lock is closed.
 * shortcut: M3U items carry no group title, so only Xtream and Stalker
 * categories are checked here; capture itself skips while the lock is open.
 */
export function injectDashboardChannelFrames(): (
    item: Pick<PortalActivityItem, 'type' | 'playlist_id' | 'title'> &
        Partial<Pick<PortalActivityItem, 'source' | 'category_id'>>
) => DashboardChannelFrame | null {
    const frameOf = injectChannelFrame();
    const parentalLock = inject(ParentalLockService, { optional: true });
    const locked = (
        item: Parameters<ReturnType<typeof injectDashboardChannelFrames>>[0]
    ): boolean => {
        if (!parentalLock?.active?.()) return false;
        if (item.source === 'xtream') {
            return parentalLock.isXtreamCategoryLocked(
                item.playlist_id,
                'live',
                Number(item.category_id)
            );
        }
        if (item.source === 'stalker') {
            return parentalLock.isStalkerCategoryLocked(
                item.playlist_id,
                'itv',
                item.category_id
            );
        }
        return false;
    };
    return (item) =>
        item.type === 'live' && !locked(item)
            ? frameOf(item.playlist_id, item.title)
            : null;
}
