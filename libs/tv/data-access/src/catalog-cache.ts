import { rows, type CatalogFailure, type Source } from '@iptvnator/tv/util';

type Row = Record<string, unknown>;

/** A stored whole list this old is still shown, then replaced in the background. */
export const CATALOG_REFRESH_MS = 6 * 60 * 60 * 1000;
/** A save time this far ahead means the TV clock moved back; treat the list as old. */
export const CLOCK_SKEW_MS = 5 * 60 * 1000;

export interface CatalogEntry {
    rows: Row[];
    savedAt: number;
}

export interface CatalogStore {
    read(
        sourceId: string,
        part: string,
        fingerprint: string,
        /** Aborted once the provider closed: the read stops, building nothing. */
        signal?: AbortSignal
    ): Promise<CatalogEntry | undefined>;
    write(
        sourceId: string,
        part: string,
        fingerprint: string,
        entry: CatalogEntry,
        /** Aborted once the TV moved to another source: the write lets its rows go at once. */
        abandoned?: AbortSignal
    ): Promise<boolean>;
    /** Keeps only lists whose source ID maps to the fingerprint they were saved with. */
    prune(keep: Map<string, string>): Promise<void>;
}

/**
 * Lists of the last opened source outlive its provider, so returning to the
 * app reads nothing again. A failed update outlives it too, so a reconnect
 * still shows why the list is old, and so do small answers kept beside the
 * lists, such as categories, for when the provider fails them.
 */
export class ResidentLists {
    private sourceId = '';
    private fingerprint = '';
    private current = new Map<string, CatalogEntry>();
    private next = new Map<string, CatalogEntry>();
    private failures = new Map<string, CatalogFailure>();
    private kept = new Map<string, unknown>();
    private unsaved = new Set<string>();
    /** Aborted whenever another source or account takes the lists over. */
    private holder = new AbortController();
    claim(sourceId: string, fingerprint: string) {
        if (sourceId !== this.sourceId || fingerprint !== this.fingerprint) {
            this.holder.abort();
            this.holder = new AbortController();
            // The previous source's provider may still be referenced while the
            // next one downloads; emptying its maps lets its lists be freed.
            this.current.clear();
            this.next.clear();
            this.failures.clear();
            this.kept.clear();
            this.unsaved.clear();
            this.sourceId = sourceId;
            this.fingerprint = fingerprint;
            this.current = new Map();
            this.next = new Map();
            this.failures = new Map();
            this.kept = new Map();
            this.unsaved = new Set();
        }
        return {
            current: this.current,
            next: this.next,
            failures: this.failures,
            kept: this.kept,
            /** Lists held in memory that could not be saved on the TV. */
            unsaved: this.unsaved,
        };
    }
    retain(keep: Map<string, string>) {
        if (this.sourceId && keep.get(this.sourceId) !== this.fingerprint)
            this.claim('', '');
    }
    /** The TV's copies are gone: the lists in memory are no longer saved. */
    unsaveAll() {
        this.current.forEach((_entry, part) => this.unsaved.add(part));
        this.next.forEach((_entry, part) => this.unsaved.add(part));
    }
    /**
     * Aborted when the current holder of the lists leaves: a reconnect to the
     * same source keeps it, while opening another source ends it for good,
     * also when the TV returns to the first source later. Work for a holder
     * that left, such as a save, lets its lists go at once.
     */
    get departure() {
        return this.holder.signal;
    }
}

export interface CatalogCache {
    store: CatalogStore;
    resident: ResidentLists;
    now?: () => number;
}

/** Identifies the account a list came from without keeping its password in the key. */
export function catalogFingerprint(source: Source): string {
    return textFingerprint(
        JSON.stringify([
            source.provider,
            source.url,
            source.username ?? '',
            source.password ?? '',
        ])
    );
}

export function textFingerprint(text: string): string {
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
function storesCatalogs(source: Source) {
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

/** A reply that is not a list, such as an error object or a web page. */
export class InvalidCatalogError extends Error {
    constructor() {
        super('The source did not return a valid catalog.');
        this.name = 'InvalidCatalogError';
    }
}

/**
 * Only an actual array proves a list, as on desktop: an error object or page
 * must fail the download, never be shown or stored as an empty list.
 */
export function validList(value: unknown) {
    if (!Array.isArray(value)) throw new InvalidCatalogError();
    return rows(value);
}
