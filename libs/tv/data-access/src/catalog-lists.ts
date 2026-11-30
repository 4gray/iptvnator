import { rows, type Source } from '@iptvnator/tv/util';

type Row = Record<string, unknown>;

/** A stored whole list this old is still shown, then replaced in the background. */
export const CATALOG_REFRESH_MS = 6 * 60 * 60 * 1000;
/** A save time this far ahead means the TV clock moved back; treat the list as old. */
const CLOCK_SKEW_MS = 5 * 60 * 1000;

export interface CatalogEntry {
    rows: Row[];
    savedAt: number;
}

export interface CatalogStore {
    read(
        sourceId: string,
        part: string,
        fingerprint: string
    ): Promise<CatalogEntry | undefined>;
    write(
        sourceId: string,
        part: string,
        fingerprint: string,
        entry: CatalogEntry
    ): Promise<boolean>;
    /** Keeps only lists whose source ID maps to the fingerprint they were saved with. */
    prune(keep: Map<string, string>): Promise<void>;
}

/** Lists of the last opened source outlive its provider, so returning to the app reads nothing again. */
export class ResidentLists {
    private sourceId = '';
    private fingerprint = '';
    private current = new Map<string, CatalogEntry>();
    private next = new Map<string, CatalogEntry>();
    claim(sourceId: string, fingerprint: string) {
        if (sourceId !== this.sourceId || fingerprint !== this.fingerprint) {
            this.sourceId = sourceId;
            this.fingerprint = fingerprint;
            this.current = new Map();
            this.next = new Map();
        }
        return { current: this.current, next: this.next };
    }
    retain(keep: Map<string, string>) {
        if (this.sourceId && keep.get(this.sourceId) !== this.fingerprint)
            this.claim('', '');
    }
}

export interface CatalogCache {
    store: CatalogStore;
    resident: ResidentLists;
    now?: () => number;
}

/** Identifies the account a list came from without keeping its password in the key. */
export function catalogFingerprint(source: Source): string {
    const text = JSON.stringify([
        source.provider,
        source.url,
        source.username ?? '',
        source.password ?? '',
    ]);
    let a = 0xdeadbeef;
    let b = 0x41c6ce57;
    for (let i = 0; i < text.length; i++) {
        const code = text.charCodeAt(i);
        a = Math.imul(a ^ code, 2654435761);
        b = Math.imul(b ^ code, 1597334677);
    }
    a =
        Math.imul(a ^ (a >>> 16), 2246822507) ^
        Math.imul(b ^ (b >>> 13), 3266489909);
    b =
        Math.imul(b ^ (b >>> 16), 2246822507) ^
        Math.imul(a ^ (a >>> 13), 3266489909);
    return (b >>> 0).toString(36) + (a >>> 0).toString(36);
}

/** Sources whose whole lists are kept on the TV. */
export function storesCatalogs(source: Source) {
    return (
        source.provider === 'xtream' ||
        (source.provider === 'm3u' && !source.m3uItems)
    );
}

export function pruneCatalogs(
    cache: CatalogCache | undefined,
    sources: Source[]
) {
    if (!cache) return Promise.resolve();
    const keep = new Map<string, string>();
    sources
        .filter(storesCatalogs)
        .forEach((source) => keep.set(source.id, catalogFingerprint(source)));
    cache.resident.retain(keep);
    return cache.store.prune(keep).catch(() => undefined);
}

function cancelled() {
    return Object.assign(new Error('The request was cancelled.'), {
        name: 'AbortError',
    });
}

/**
 * Only an actual array proves a list, as on desktop: an error object or page
 * must fail the download, never be shown or stored as an empty list.
 */
export function validList(value: unknown) {
    if (!Array.isArray(value))
        throw new Error('The source did not return a valid catalog.');
    return rows(value);
}

/**
 * Whole provider lists: memory first, then the TV's stored copy, then the provider.
 * An old stored copy is shown at once and replaced in the background. A refreshed
 * list is adopted only by a first-page request, so later pages never mix two lists.
 */
export class CatalogLists {
    private memory: Map<string, CatalogEntry>;
    private staged: Map<string, CatalogEntry>;
    private loading = new Map<string, Promise<Row[]>>();
    private checked = new Set<string>();
    private refreshes = Promise.resolve();
    private closed = new AbortController();
    private fingerprint: string;
    private now: () => number;
    constructor(
        private source: Source,
        private download: (part: string, signal: AbortSignal) => Promise<Row[]>,
        private cache?: CatalogCache
    ) {
        this.fingerprint = catalogFingerprint(source);
        this.now = cache?.now ?? (() => Date.now());
        const lists = cache?.resident.claim(source.id, this.fingerprint) ?? {
            current: new Map<string, CatalogEntry>(),
            next: new Map<string, CatalogEntry>(),
        };
        this.memory = lists.current;
        this.staged = lists.next;
    }
    async get(part: string, adopt: boolean, signal: AbortSignal) {
        const next = adopt ? this.staged.get(part) : undefined;
        if (next) {
            this.staged.delete(part);
            this.memory.set(part, next);
        }
        const held = this.memory.get(part);
        if (held) {
            this.check(part, held.savedAt);
            return held.rows;
        }
        return this.join(part, signal);
    }
    peek(part: string) {
        return this.memory.get(part)?.rows;
    }
    /** Changes when a different whole list replaced the one earlier pages came from. */
    revision(part: string) {
        return this.memory.get(part)?.savedAt ?? 0;
    }
    dispose() {
        this.closed.abort();
        this.loading.clear();
        if (!this.cache) {
            this.memory.clear();
            this.staged.clear();
        }
    }
    /**
     * A caller that leaves stops waiting, but the download goes on until the
     * provider closes: the next screen joins it instead of starting again.
     */
    private join(part: string, signal: AbortSignal): Promise<Row[]> {
        let load = this.loading.get(part);
        if (!load) {
            const started = this.load(part);
            const forget = () => {
                if (this.loading.get(part) === started)
                    this.loading.delete(part);
            };
            started.then(forget, forget);
            this.loading.set(part, started);
            load = started;
        }
        const shared = load;
        const closed = this.closed.signal;
        return new Promise<Row[]>((resolve, reject) => {
            const leave = () => {
                signal.removeEventListener('abort', cancel);
                closed.removeEventListener('abort', cancel);
            };
            const cancel = () => {
                leave();
                reject(cancelled());
            };
            if (signal.aborted || closed.aborted) {
                reject(cancelled());
                return;
            }
            signal.addEventListener('abort', cancel);
            closed.addEventListener('abort', cancel);
            shared.then(
                (rows) => {
                    leave();
                    resolve(rows);
                },
                (error) => {
                    leave();
                    reject(error);
                }
            );
        });
    }
    private async load(part: string) {
        const signal = this.closed.signal;
        const stored = this.cache
            ? await this.cache.store
                  .read(this.source.id, part, this.fingerprint)
                  .catch(() => undefined)
            : undefined;
        if (stored) {
            if (!signal.aborted) {
                this.memory.set(part, stored);
                this.check(part, stored.savedAt);
            }
            return stored.rows;
        }
        if (signal.aborted) throw cancelled();
        const rows = await this.download(part, signal);
        if (!signal.aborted) {
            const entry = { rows, savedAt: this.now() };
            this.memory.set(part, entry);
            void this.save(part, entry);
        }
        return rows;
    }
    private check(part: string, savedAt: number) {
        if (!this.cache || this.checked.has(part) || this.staged.has(part))
            return;
        const age = this.now() - savedAt;
        if (age < CATALOG_REFRESH_MS && age > -CLOCK_SKEW_MS) return;
        this.checked.add(part);
        // One list at a time bounds the memory a refresh needs beside the shown lists.
        this.refreshes = this.refreshes.then(() => this.refresh(part));
    }
    private async refresh(part: string) {
        const signal = this.closed.signal;
        if (signal.aborted) return;
        try {
            const rows = await this.download(part, signal);
            if (signal.aborted) return;
            const entry = { rows, savedAt: this.now() };
            this.staged.set(part, entry);
            await this.save(part, entry);
        } catch {
            // The stored list stays in use; the next session tries again.
        }
    }
    private save(part: string, entry: CatalogEntry) {
        return this.cache
            ? this.cache.store
                  .write(this.source.id, part, this.fingerprint, entry)
                  .catch(() => false)
            : Promise.resolve(false);
    }
}
