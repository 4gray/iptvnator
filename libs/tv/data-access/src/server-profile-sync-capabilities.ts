import { FAVORITES_SYNC_CAPABILITY } from '@iptvnator/shared/interfaces/favorites-sync';
import { ACTIVITY_SYNC_CAPABILITY } from '@iptvnator/shared/interfaces/activity-sync';
import { HISTORY_SYNC_CAPABILITY } from '@iptvnator/shared/interfaces/history-sync';

export function personalSyncCapabilities(capabilities: unknown): boolean {
    return (
        Array.isArray(capabilities) &&
        [
            FAVORITES_SYNC_CAPABILITY,
            ACTIVITY_SYNC_CAPABILITY,
            HISTORY_SYNC_CAPABILITY,
        ].every((capability) => capabilities.includes(capability))
    );
}
