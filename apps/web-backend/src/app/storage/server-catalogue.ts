import { createHash } from 'node:crypto';
import type {
    Playlist,
    SourceDefinition,
    XtreamCatalogueQuery,
} from '@iptvnator/shared/interfaces';
import { sourceFromPlaylist } from '@iptvnator/shared/interfaces/source-definition';
import { ServerFavoriteService } from './favorites-service';
import type { ServerStorage } from './server-storage';
import { StorageRequestError } from './storage-route-errors';
import { cataloguePage, type CatalogueIndex } from './catalogue-index';
import type { StoredCatalogueFetcher } from './catalogue-fetch';
import { buildCatalogueInWorker } from './catalogue-worker';
import type { CategorySelectionSnapshot } from '@iptvnator/shared/interfaces/category-selection';
const TTL = 6 * 60 * 60 * 1000;
const MAX_INDEXES = 6,
    MAX_BYTES = 256 * 1024 * 1024,
    MAX_BUILDS = 2;
const changed = () =>
    new StorageRequestError(
        409,
        'catalogue_source_changed',
        'Catalogue source changed. Retry.'
    );
const unavailable = () =>
    new StorageRequestError(
        502,
        'catalogue_unavailable',
        'Server catalogue unavailable. Retry shortly.'
    );
type Captured = { source: SourceDefinition; key: string };
type Job = {
    key: string;
    tag: string;
    abort: AbortController;
    promise: Promise<void>;
};

export class ServerCatalogue {
    private entries = new Map<string, CatalogueIndex>();
    private pending = new Map<string, Job>();
    private active = new Set<Job>();
    private revision = 0;
    private contexts: ServerFavoriteService;
    constructor(
        private storage: ServerStorage,
        private fetch: StoredCatalogueFetcher
    ) {
        this.contexts = new ServerFavoriteService(storage);
    }
    private capture(id: string): Captured {
        const document = this.storage.playlists.getMeta(id);
        if (!document)
            throw new StorageRequestError(
                404,
                'playlist_missing',
                'Source no longer exists.'
            );
        const source = sourceFromPlaylist(
            document as unknown as Playlist,
            false
        );
        if (
            source.kind !== 'xtream' ||
            typeof source.serverUrl !== 'string' ||
            typeof source.username !== 'string' ||
            !source.username ||
            (typeof source.password !== 'string' &&
                source.password !== undefined) ||
            (typeof source.userAgent !== 'string' &&
                source.userAgent !== undefined)
        )
            throw new StorageRequestError(
                400,
                'unsupported_catalogue',
                'This source does not support server catalogue.'
            );
        let url: URL;
        try {
            url = new URL(source.serverUrl);
        } catch {
            throw new StorageRequestError(
                400,
                'unsupported_catalogue',
                'Invalid source URL.'
            );
        }
        if (
            !['http:', 'https:'].includes(url.protocol) ||
            url.username ||
            url.password
        )
            throw new StorageRequestError(
                400,
                'unsupported_catalogue',
                'Invalid source URL.'
            );
        const context = this.contexts.context(id);
        const key = createHash('sha256')
            .update(
                JSON.stringify([
                    context.sourceIncarnation,
                    source.serverUrl,
                    source.username,
                    source.password,
                    source.userAgent,
                ])
            )
            .digest('hex');
        return { source, key };
    }
    private current(id: string, captured: Captured) {
        try {
            if (this.capture(id).key === captured.key) return;
        } catch {
            /* missing/unsupported replacement */
        }
        throw changed();
    }
    private discard(slot: string) {
        const entry = this.entries.get(slot);
        if (entry) {
            this.entries.delete(slot);
            entry.db.close();
        }
    }
    private invalidate(id: string) {
        for (const kind of ['movie', 'series', 'live']) {
            const slot = id + ':' + kind;
            this.discard(slot);
            this.pending.get(slot)?.abort.abort();
        }
    }
    private remember(slot: string, entry: CatalogueIndex) {
        this.discard(slot);
        this.entries.set(slot, entry);
        let bytes = [...this.entries.values()].reduce(
            (sum, value) => sum + value.bytes,
            0
        );
        while (this.entries.size > MAX_INDEXES || bytes > MAX_BYTES) {
            const oldest = this.entries.keys().next().value!;
            bytes -= this.entries.get(oldest)!.bytes;
            this.discard(oldest);
        }
    }
    private start(
        slot: string,
        id: string,
        captured: Captured,
        query: XtreamCatalogueQuery,
        tag: string
    ) {
        const old = this.pending.get(slot);
        if (
            old?.key === captured.key &&
            old.tag === tag &&
            !old.abort.signal.aborted
        )
            return old.promise;
        if (old) old.abort.abort();
        if (this.active.size >= MAX_BUILDS)
            throw new StorageRequestError(
                503,
                'catalogue_busy',
                'Catalogue server busy. Retry shortly.'
            );
        const abort = new AbortController();
        // Coalesced builds have a single bounded lifetime independent of any one disconnected caller.
        const timer = setTimeout(() => abort.abort(), 300000);
        timer.unref();
        const job: Job = {
            key: captured.key,
            tag,
            abort,
            promise: Promise.resolve(),
        };
        job.promise = this.build(
            slot,
            id,
            captured,
            query,
            tag,
            abort.signal
        ).finally(() => {
            clearTimeout(timer);
            this.active.delete(job);
            if (this.pending.get(slot) === job) this.pending.delete(slot);
        });
        this.active.add(job);
        this.pending.set(slot, job);
        return job.promise;
    }
    private async build(
        slot: string,
        id: string,
        captured: Captured,
        query: XtreamCatalogueQuery,
        tag: string,
        signal: AbortSignal
    ) {
        const titles = await this.fetch(
            captured.source,
            query.kind,
            'titles',
            signal
        );
        signal.throwIfAborted();
        this.current(id, captured);
        this.requireGeneration(id, tag);
        const categories = await this.fetch(
            captured.source,
            query.kind,
            'categories',
            signal
        );
        signal.throwIfAborted();
        this.current(id, captured);
        this.requireGeneration(id, tag);
        this.revision = Math.max(this.revision + 1, Date.now());
        const index = await buildCatalogueInWorker(
            titles,
            categories,
            {
                source: captured.source,
                kind: query.kind,
                key: captured.key,
                revision: this.revision,
                now: Date.now(),
            },
            signal
        );
        try {
            signal.throwIfAborted();
            this.current(id, captured);
            this.requireGeneration(id, tag);
            this.remember(slot, index);
        } catch (error) {
            index.db.close();
            throw error;
        }
    }
    private requireGeneration(id: string, tag: string | undefined): string {
        // Exact identity fence, not a wildcard/list cache validator.
        if (!tag || tag !== this.storage.revisions.etag(id))
            throw new StorageRequestError(
                412,
                'catalogue_source_changed',
                'Verify the current stored source before querying catalogue.'
            );
        return tag;
    }
    async page(
        id: string,
        query: XtreamCatalogueQuery,
        expectedTag?: string,
        selection?: CategorySelectionSnapshot
    ) {
        let captured: Captured;
        try {
            captured = this.capture(id);
        } catch (error) {
            this.invalidate(id);
            throw error;
        }
        const sourceEtag = this.requireGeneration(id, expectedTag);
        const slot = id + ':' + query.kind;
        if (this.entries.get(slot)?.key !== captured.key) this.discard(slot);
        let entry = this.entries.get(slot),
            stale = false;
        if (query.cacheOnly && (!entry || Date.now() - entry.at > TTL)) {
            this.requireGeneration(id, sourceEtag);
            return {
                items: [],
                total: 0,
                page: query.page,
                limit: query.limit,
                categories: [],
                revision: 0,
                sourceEtag,
                ...(selection ? { categorySelectionEtag: selection.etag } : {}),
                lookup: true as const,
                uncached: true as const,
            };
        }
        if (query.refresh || !entry || Date.now() - entry.at > TTL) {
            try {
                await this.start(slot, id, captured, query, sourceEtag);
            } catch (error) {
                this.current(id, captured);
                if (this.entries.get(slot)?.key !== captured.key)
                    throw error instanceof StorageRequestError
                        ? error
                        : unavailable();
                stale = true;
            }
            this.current(id, captured);
            entry = this.entries.get(slot);
        }
        if (!entry || entry.key !== captured.key) throw unavailable();
        this.entries.delete(slot);
        this.entries.set(slot, entry);
        this.requireGeneration(id, sourceEtag);
        return {
            ...cataloguePage(entry, query, stale, selection),
            sourceEtag,
            ...(selection ? { categorySelectionEtag: selection.etag } : {}),
        };
    }
}
