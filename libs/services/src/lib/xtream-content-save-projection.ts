import { projectXtreamContentStream } from '@iptvnator/shared/interfaces';

/**
 * Temporary rollback kill switch: set
 * `localStorage['xtream-import:project-content-fields'] = 'off'` to send
 * whole provider items to the import again. Scheduled for removal within two
 * releases.
 */
export const XTREAM_CONTENT_PROJECTION_KILL_SWITCH_KEY =
    'xtream-import:project-content-fields';

function isProjectionEnabled(): boolean {
    try {
        return (
            globalThis.localStorage?.getItem(
                XTREAM_CONTENT_PROJECTION_KILL_SWITCH_KEY
            ) !== 'off'
        );
    } catch {
        return true;
    }
}

/**
 * Catalog items reduced to the fields the import stores, so the rest (plot,
 * cast, trailer, …) is not cloned to the main process and on to the SQLite
 * worker for every item. The caller's array is left untouched.
 */
export function projectXtreamContentForSave<T extends object>(
    streams: readonly T[]
): T[] {
    if (!isProjectionEnabled()) return streams as T[];
    return streams.map(
        (stream) =>
            projectXtreamContentStream(stream as Record<string, unknown>) as T
    );
}
