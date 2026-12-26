import { firstValueFrom } from 'rxjs';
import type { PlaylistsService } from '@iptvnator/services';
import { sourceConnection } from '@iptvnator/services/source-sync/connection';
import type {
    SourceSyncService,
    SyncedSource,
} from '@iptvnator/services/source-sync';

/**
 * Set to 'off' to let every favorites, history and activity poll read all
 * stored playlists again, as before. Scheduled for removal within two releases.
 */
export const SYNC_SOURCE_LIST_KILL_SWITCH_KEY = 'sync-poll:source-list';

function isSourceListEnabled(): boolean {
    try {
        return (
            globalThis.localStorage?.getItem(
                SYNC_SOURCE_LIST_KILL_SWITCH_KEY
            ) !== 'off'
        );
    } catch {
        return true;
    }
}

type PlaylistReader = Pick<PlaylistsService, 'getAllPlaylists'>;

/** Every stored source, for actions that need the rows of this moment. */
export async function readStoredSources(
    playlists: PlaylistReader
): Promise<readonly SyncedSource[]> {
    return (await firstValueFrom(playlists.getAllPlaylists())).map((row) => ({
        id: row._id,
        title: row.title || row.filename || row._id,
        portal: !!(row.serverUrl || row.portalUrl || row.macAddress),
    }));
}

/**
 * Sources for a poll. In a browser the full read deserializes every playlist
 * with its channels, so it only runs while the inventory cannot answer.
 */
export async function readPolledSources(
    sources: Pick<SourceSyncService, 'inventory'>,
    playlists: PlaylistReader
): Promise<readonly SyncedSource[]> {
    const known = isSourceListEnabled() ? sources.inventory : null;
    return known ?? readStoredSources(playlists);
}

/** Source IDs for a poll; records the titles unless the server changed meanwhile. */
export async function pollSourceIds(
    sources: Pick<SourceSyncService, 'inventory'>,
    playlists: PlaylistReader,
    titles: Map<string, string>
): Promise<string[]> {
    const instance = sourceConnection()?.instanceId;
    const polled = await readPolledSources(sources, playlists);
    if (sourceConnection()?.instanceId === instance)
        for (const { id, title } of polled) titles.set(id, title);
    return polled.map(({ id }) => id);
}
