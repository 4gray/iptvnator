import {
    DOWNLOAD_ARTWORK_MAX_CACHE_BYTES,
    downloadArtworkKey,
    downloadArtworkLocalUrl,
    type DownloadArtworkStore,
} from '../../services/download-artwork-store';
import type { FetchedDownloadArtwork } from './download-artwork-fetch';
import {
    collectDownloadArtworkUrls,
    collectReferencedDownloadArtwork,
    type DownloadArtworkReference,
    type DownloadArtworkRow,
} from './download-artwork-references';
import { createLogger } from '@iptvnator/shared/logging';

const logger = createLogger('Downloads');

/** A failed image is not retried before this, so offline reconciles stay quiet. */
export const DOWNLOAD_ARTWORK_RETRY_MS = 10 * 60 * 1000;
/** List reads re-arm a reconcile at most this often (e.g. after reconnecting). */
export const DOWNLOAD_ARTWORK_STALE_MS = 10 * 60 * 1000;
const FETCH_CONCURRENCY = 2;

export interface DownloadArtworkCacheDependencies {
    readonly store: DownloadArtworkStore;
    readonly loadRows: () => Promise<readonly DownloadArtworkRow[]>;
    readonly fetch: (
        url: string,
        streamUrl: string
    ) => Promise<FetchedDownloadArtwork>;
    /** Tells the renderer to re-read the list once artwork appeared or left. */
    readonly onChanged: () => void;
    readonly now?: () => number;
    readonly maxCacheBytes?: number;
}

/**
 * Reference-counted offline artwork. Every reconcile derives the wanted set
 * from completed rows, deletes cached files nothing references any more, and
 * fetches what is missing. Runs are single-flight with one trailing rerun, so
 * cleanup and fetching never interleave and a burst of triggers costs at most
 * two passes. Failures never touch download state.
 */
export class DownloadArtworkCache {
    private running: Promise<void> | null = null;
    private rerun = false;
    private lastRunAt = Number.NEGATIVE_INFINITY;
    private readonly failures = new Map<string, number>();
    /** Bytes accepted by a concurrent worker but not yet indexed. */
    private pendingBytes = 0;
    private readonly now: () => number;

    constructor(private readonly deps: DownloadArtworkCacheDependencies) {
        this.now = deps.now ?? Date.now;
    }

    /** Fire-and-forget; resolves when the scheduled pass (and rerun) settled. */
    schedule(): Promise<void> {
        if (this.running) {
            this.rerun = true;
            return this.running;
        }
        this.running = this.drain().finally(() => {
            this.running = null;
        });
        return this.running;
    }

    scheduleIfStale(): void {
        if (
            !this.running &&
            this.now() - this.lastRunAt >= DOWNLOAD_ARTWORK_STALE_MS
        ) {
            void this.schedule();
        }
    }

    /** Remote URL → local protocol URL for this row's cached artwork. */
    async localArtworkFor(
        row: DownloadArtworkRow
    ): Promise<Record<string, string> | undefined> {
        try {
            await this.deps.store.load();
        } catch {
            return undefined;
        }
        const entries = collectDownloadArtworkUrls(row)
            .map((url) => [url, downloadArtworkKey(url)] as const)
            .filter(([, key]) => this.deps.store.has(key))
            .map(([url, key]) => [url, downloadArtworkLocalUrl(key)] as const);
        return entries.length === 0 ? undefined : Object.fromEntries(entries);
    }

    private async drain(): Promise<void> {
        do {
            this.rerun = false;
            this.lastRunAt = this.now();
            try {
                if (await this.reconcile()) this.deps.onChanged();
            } catch (error) {
                logger.warn(
                    'Offline artwork reconcile failed:',
                    error instanceof Error ? error.name : 'Error'
                );
            }
        } while (this.rerun);
    }

    private async reconcile(): Promise<boolean> {
        const { store } = this.deps;
        let changed = (await store.revalidate()) > 0;
        const referenced = collectReferencedDownloadArtwork(
            await this.deps.loadRows()
        );
        for (const key of store.keys()) {
            // A file that cannot be deleted stays indexed and is retried.
            if (!referenced.has(key) && (await store.remove(key))) {
                changed = true;
            }
        }
        for (const key of this.failures.keys()) {
            if (!referenced.has(key)) this.failures.delete(key);
        }
        const missing = [...referenced].filter(
            ([key]) =>
                !store.has(key) && (this.failures.get(key) ?? 0) <= this.now()
        );
        const queue = [...missing];
        const worker = async (): Promise<void> => {
            for (let next = queue.shift(); next; next = queue.shift()) {
                if (await this.cacheOne(next[0], next[1])) changed = true;
            }
        };
        await Promise.all(
            Array.from({ length: FETCH_CONCURRENCY }, () => worker())
        );
        return changed;
    }

    private async cacheOne(
        key: string,
        reference: DownloadArtworkReference
    ): Promise<boolean> {
        const { store } = this.deps;
        const maxCacheBytes =
            this.deps.maxCacheBytes ?? DOWNLOAD_ARTWORK_MAX_CACHE_BYTES;
        const used = (): number => store.totalBytes() + this.pendingBytes;
        if (used() >= maxCacheBytes) return false;
        let reserved = 0;
        try {
            const artwork = await this.deps.fetch(
                reference.url,
                reference.streamUrl
            );
            if (used() + artwork.bytes.byteLength > maxCacheBytes) return false;
            reserved = artwork.bytes.byteLength;
            this.pendingBytes += reserved;
            await store.write(key, artwork.extension, artwork.bytes);
            this.failures.delete(key);
            return true;
        } catch (error) {
            // Never log the URL: provider artwork paths can identify accounts.
            this.failures.set(key, this.now() + DOWNLOAD_ARTWORK_RETRY_MS);
            logger.warn(
                'Offline artwork unavailable; keeping the remote image:',
                error instanceof Error ? error.message : 'Error'
            );
            return false;
        } finally {
            this.pendingBytes -= reserved;
        }
    }
}
