/**
 * Loads of one M3U playlist's favorite channels for the dashboard rails.
 * Each load makes the database worker parse the playlist's whole document
 * (about 80 ms for 100,000 channels), and one favorite click used to start
 * three: on the optimistic state change, queued ahead of the write itself,
 * and twice more on its acknowledgement.
 *
 * - Loads for the same playlist and fingerprint share one read.
 * - A refresh of a list that is already shown waits `REFRESH_DELAY_MS`, so
 *   the write reaches the worker first, and yields to a newer request for
 *   the same playlist that arrived meanwhile.
 *
 * The first load of a playlist is not delayed.
 */
export const DASHBOARD_M3U_FAVORITE_LOADS_KILL_SWITCH_KEY =
    'dashboard:m3u-favorite-loads';

export const M3U_FAVORITE_REFRESH_DELAY_MS = 150;

/** `localStorage['dashboard:m3u-favorite-loads'] = 'off'` restores one read per request. */
export function isCoalescedM3uFavoriteLoadEnabled(): boolean {
    try {
        return (
            globalThis.localStorage?.getItem(
                DASHBOARD_M3U_FAVORITE_LOADS_KILL_SWITCH_KEY
            ) !== 'off'
        );
    } catch {
        return true;
    }
}

interface PendingLoad<T> {
    readonly fingerprint: string;
    promise: Promise<T>;
    /** Set by `clear()`: a read still waiting resolves to this instead. */
    cleared?: { readonly value: T };
}

export class M3uFavoriteLoadCoalescer<T> {
    private readonly pending = new Map<string, PendingLoad<T>>();

    constructor(
        private readonly wait: (ms: number) => Promise<void> = (ms) =>
            new Promise((resolve) => setTimeout(resolve, ms))
    ) {}

    /**
     * @param refresh the playlist's favorites are already shown, so this
     *   load follows a change and may wait.
     */
    run(
        playlistId: string,
        fingerprint: string,
        refresh: boolean,
        load: () => Promise<T>
    ): Promise<T> {
        if (!isCoalescedM3uFavoriteLoadEnabled()) {
            return load();
        }
        const current = this.pending.get(playlistId);
        if (current?.fingerprint === fingerprint) {
            return current.promise;
        }

        const entry: PendingLoad<T> = {
            fingerprint,
            promise: Promise.resolve(undefined as T),
        };
        this.pending.set(playlistId, entry);
        entry.promise = (async () => {
            if (refresh) {
                await this.wait(M3U_FAVORITE_REFRESH_DELAY_MS);
                const latest = this.pending.get(playlistId);
                if (latest && latest !== entry) {
                    return latest.promise;
                }
                if (entry.cleared) {
                    return entry.cleared.value;
                }
            }
            return load();
        })().finally(() => {
            if (this.pending.get(playlistId) === entry) {
                this.pending.delete(playlistId);
            }
        });
        return entry.promise;
    }

    /**
     * Forgets every load. One still waiting out its delay reads nothing and
     * resolves to `cleared`; one already reading finishes for its callers.
     */
    clear(cleared: T): void {
        for (const entry of this.pending.values()) {
            entry.cleared = { value: cleared };
        }
        this.pending.clear();
    }
}
