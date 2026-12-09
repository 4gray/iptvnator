/** Why the last download of a whole list failed, in terms a viewer can act on. */
export type CatalogFailureReason =
    | 'offline'
    | 'timeout'
    | 'invalid'
    | 'refused'
    | 'unreachable'
    | 'interrupted'
    | 'too-large'
    | 'service'
    | 'provider'
    | 'server';

export interface CatalogFailure {
    reason: CatalogFailureReason;
    /** HTTP status, when one explains the failure. */
    status?: number;
    at: number;
}

/**
 * - `loading`: the first download is running; nothing is shown yet.
 * - `updating`: a newer list is downloading beside the shown one.
 * - `ready`: a newer list arrived; the next first page or Update now shows it.
 * - `failed`: the last download failed; any shown list stays.
 */
export type CatalogSyncState =
    'loading' | 'current' | 'updating' | 'ready' | 'failed';

export interface CatalogSync {
    /** When the shown list was downloaded; 0 before any list arrived. */
    savedAt: number;
    state: CatalogSyncState;
    failure?: CatalogFailure;
    /** False when the list lives only until the app closes. */
    saved: boolean;
}

const FAILURE_LABELS: Record<CatalogFailureReason, string> = {
    offline: 'TV is offline',
    timeout: 'took too long',
    invalid: 'source sent no list',
    refused: 'access refused',
    unreachable: 'couldn’t connect',
    interrupted: 'reply was cut short',
    'too-large': 'list is too large',
    service: 'TV service didn’t start',
    provider: 'provider error',
    server: 'server error',
};

export function failureLabel(failure: CatalogFailure): string {
    const label = FAILURE_LABELS[failure.reason];
    return (failure.reason === 'provider' || failure.reason === 'server') &&
        failure.status
        ? `${label} ${failure.status}`
        : label;
}

function startOfDay(at: number, daysBack = 0) {
    const date = new Date(at);
    return new Date(
        date.getFullYear(),
        date.getMonth(),
        date.getDate() - daysBack
    ).getTime();
}

export function lastUpdatedLabel(savedAt: number, now = Date.now()): string {
    if (!savedAt) return 'Not downloaded yet';
    const date = new Date(savedAt);
    const time = date.toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
    });
    const day =
        savedAt >= startOfDay(now) && savedAt < startOfDay(now, -1)
            ? 'today'
            : savedAt >= startOfDay(now, 1) && savedAt < startOfDay(now)
              ? 'yesterday'
              : date.toLocaleDateString([], {
                    weekday: 'short',
                    month: 'short',
                    day: 'numeric',
                });
    return `Last updated ${day}, ${time}`;
}

export function syncStatusLabel(sync: CatalogSync): string {
    if (sync.state === 'loading') return 'Downloading…';
    if (sync.state === 'updating') return 'Updating…';
    if (sync.state === 'ready') return 'New list ready';
    if (sync.state === 'failed')
        return sync.failure
            ? `Update failed: ${failureLabel(sync.failure)}`
            : 'Update failed';
    return sync.saved ? 'Up to date' : 'Not saved on this TV';
}
