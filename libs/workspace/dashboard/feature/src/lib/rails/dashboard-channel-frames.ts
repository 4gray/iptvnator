import {
    injectChannelFrame,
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
 * `injectChannelFrame` withholds frames of sources with locked categories
 * while the parental lock is closed.
 */
export function injectDashboardChannelFrames(): (
    item: Pick<PortalActivityItem, 'type' | 'playlist_id' | 'title'>
) => DashboardChannelFrame | null {
    const frameOf = injectChannelFrame();
    return (item) =>
        item.type === 'live' ? frameOf(item.playlist_id, item.title) : null;
}
