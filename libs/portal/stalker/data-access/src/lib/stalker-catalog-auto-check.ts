import type { PlaylistMeta } from '@iptvnator/shared/interfaces';
import {
    isStalkerCatalogCheckDue,
    type StalkerCatalogChecksService,
} from './stalker-catalog-checks.service';
import type { StalkerCatalogSyncService } from './stalker-catalog-sync.service';

/**
 * Starts the refresh of every local copy whose schedule is due. The copies
 * are refreshed one after another by the sync service's own queue, and a
 * source without a schedule is not even read.
 */
export async function runDueStalkerCatalogChecks(
    sync: Pick<StalkerCatalogSyncService, 'open' | 'snapshot' | 'start'>,
    checks: Pick<StalkerCatalogChecksService, 'record' | 'expectScheduled'>,
    playlists: readonly PlaylistMeta[],
    /** Asked after every read: the lab may be switched off meanwhile. */
    isEnabled: () => boolean = () => true,
    now: number = Date.now()
): Promise<void> {
    for (const playlist of playlists) {
        const record = checks.record(playlist._id);
        if (!(record.intervalDays > 0)) {
            continue;
        }
        // Reads the stored state. A check that the app's exit interrupted
        // is continued; a first copy that was interrupted is not, its own
        // source page does that when the user returns to it.
        const finishedOnce = () =>
            (sync.snapshot(playlist._id)?.types ?? []).every(
                (state) => !!state.completedAt
            );
        await sync.open(playlist, () => isEnabled() && finishedOnce());
        if (!isEnabled()) {
            return;
        }
        const types = sync.snapshot(playlist._id)?.types ?? [];
        if (isStalkerCatalogCheckDue(record, types, now)) {
            checks.expectScheduled(playlist._id);
            await sync.start(playlist);
        }
    }
}
