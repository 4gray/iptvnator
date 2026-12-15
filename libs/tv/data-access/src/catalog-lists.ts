import type { CatalogFailure, CatalogSync, Source } from '@iptvnator/tv/util';
import {
    CATALOG_REFRESH_MS,
    catalogFingerprint,
    CLOCK_SKEW_MS,
    type CatalogCache,
    type CatalogEntry,
} from './catalog-cache';
import { describeError, exceedsSizeLimit, failureOf } from './failure-reason';
import { tvLog } from './tv-log';

type Row = Record<string, unknown>;

const PROVIDER_NAMES: Record<string, string> = {
    xtream: 'Xtream',
    m3u: 'M3U',
    stalker: 'Stalker',
};
const PART_NAMES: Record<string, string> = {
    vod: 'movie list',
    series: 'series list',
    live: 'channel list',
    playlist: 'playlist',
};

const seconds = (since: number) =>
    `${((Date.now() - since) / 1000).toFixed(1)} s`;
const entries = (list: Row[]) =>
    `${list.length.toLocaleString()} ${list.length === 1 ? 'entry' : 'entries'}`;

function age(ms: number) {
    const minutes = Math.round(Math.max(0, ms) / 60000);
    return minutes < 90 ? `${minutes} min` : `${Math.round(minutes / 60)} h`;
}

function cancelled() {
    return Object.assign(new Error('The request was cancelled.'), {
        name: 'AbortError',
    });
}

/**
 * Whole provider lists: memory first, then the TV's stored copy, then the provider.
 * An old stored copy is shown at once and replaced in the background. A refreshed
 * list is adopted only by a first-page request or {@link update}, so later pages
 * never mix two lists.
 */
export class CatalogLists {
    private memory: Map<string, CatalogEntry>;
    private staged: Map<string, CatalogEntry>;
    private failures: Map<string, CatalogFailure>;
    private kept: Map<string, unknown>;
    private unsaved: Set<string>;
    private loading = new Map<string, Promise<Row[]>>();
    private refreshing = new Map<string, Promise<void>>();
    private checked = new Set<string>();
    private refreshes = Promise.resolve();
    private listeners = new Set<() => void>();
    /**
     * Lists a gateway refused for their size, per provider: every caller would
     * otherwise download the same oversized list again. Update now, a grid's
     * Retry loading ({@link forgetRefusal}), Retry connection or the next
     * provider try once more.
     */
    private refused = new Map<string, unknown>();
    private closed = new AbortController();
    private fingerprint: string;
    /** Aborted once another source takes over the resident lists this provider claimed. */
    private departure?: AbortSignal;
    private now: () => number;
    private log = tvLog();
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
            failures: new Map<string, CatalogFailure>(),
            kept: new Map<string, unknown>(),
            unsaved: new Set<string>(),
        };
        this.departure = cache?.resident.departure;
        this.memory = lists.current;
        this.staged = lists.next;
        this.failures = lists.failures;
        this.kept = lists.kept;
        this.unsaved = lists.unsaved;
    }
    async get(part: string, adopt: boolean, signal: AbortSignal) {
        if (adopt) this.adopt(part);
        const held = this.memory.get(part);
        if (held) {
            this.check(part, held.savedAt);
            return held.rows;
        }
        if (this.refused.has(part)) throw this.refused.get(part);
        return this.join(part, signal);
    }
    peek(part: string) {
        return this.memory.get(part)?.rows;
    }
    /** An explicit retry: the next request downloads a refused list again. */
    forgetRefusal(part: string) {
        this.refused.delete(part);
    }
    /** Keeps a small answer, such as categories, for when the provider fails it. */
    remember(key: string, value: unknown) {
        this.kept.set(key, value);
    }
    recall(key: string): unknown {
        return this.kept.get(key);
    }
    /** Changes when a different whole list replaced the one earlier pages came from. */
    revision(part: string) {
        return this.memory.get(part)?.savedAt ?? 0;
    }
    sync(part: string): CatalogSync | undefined {
        const held = this.memory.get(part);
        const failure = this.failures.get(part);
        const state = this.staged.has(part)
            ? 'ready'
            : this.refreshing.has(part)
              ? 'updating'
              : !held && this.loading.has(part)
                ? 'loading'
                : failure
                  ? 'failed'
                  : held
                    ? 'current'
                    : undefined;
        if (!state) return undefined;
        return {
            savedAt: held?.savedAt ?? 0,
            state,
            failure,
            saved: !!held && !!this.cache && !this.unsaved.has(part),
        };
    }
    watch(listener: () => void) {
        this.listeners.add(listener);
        return () => {
            this.listeners.delete(listener);
        };
    }
    /**
     * Shows the newest list now: a ready one at once, otherwise after
     * downloading it, joining a download already running. True when the next
     * first page shows a list that was not shown before.
     */
    async update(part: string): Promise<boolean> {
        const signal = this.closed.signal;
        if (signal.aborted) return false;
        this.checked.add(part);
        this.refused.delete(part);
        this.log.info('lists', `${this.name(part)}: Update now`);
        if (!this.memory.has(part)) {
            try {
                await this.join(part, signal);
                return !signal.aborted;
            } catch {
                return false;
            }
        }
        if (!this.staged.has(part)) await this.queueRefresh(part);
        return !signal.aborted && this.adopt(part);
    }
    dispose() {
        this.closed.abort();
        this.loading.clear();
        this.refreshing.clear();
        this.listeners.clear();
        if (!this.cache) {
            this.memory.clear();
            this.staged.clear();
            this.failures.clear();
            this.kept.clear();
            this.unsaved.clear();
        }
    }
    private name(part: string) {
        return `${PROVIDER_NAMES[this.source.provider] ?? 'Source'} ${
            PART_NAMES[part] ?? 'list'
        }`;
    }
    private changed() {
        this.listeners.forEach((listener) => listener());
    }
    private adopt(part: string) {
        const next = this.staged.get(part);
        if (!next) return false;
        this.staged.delete(part);
        this.memory.set(part, next);
        this.changed();
        return true;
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
                if (this.loading.get(part) !== started) return;
                this.loading.delete(part);
                this.changed();
            };
            started.then(forget, forget);
            this.loading.set(part, started);
            this.changed();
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
        const started = Date.now();
        const stored = this.cache
            ? await this.cache.store
                  .read(this.source.id, part, this.fingerprint, signal)
                  .catch(() => undefined)
            : undefined;
        if (stored) {
            if (!signal.aborted) {
                this.memory.set(part, stored);
                this.log.info(
                    'lists',
                    `${this.name(part)}: ${entries(stored.rows)} read from this TV in ${seconds(
                        started
                    )}, saved ${age(this.now() - stored.savedAt)} ago`
                );
                this.check(part, stored.savedAt);
            }
            return stored.rows;
        }
        if (signal.aborted) throw cancelled();
        let rows: Row[];
        try {
            rows = await this.download(part, signal);
        } catch (error) {
            if (!signal.aborted) this.fail(part, error, started);
            throw error;
        }
        if (!signal.aborted) {
            const entry = { rows, savedAt: this.now() };
            this.failures.delete(part);
            this.memory.set(part, entry);
            this.log.info(
                'lists',
                `${this.name(part)}: ${entries(rows)} downloaded in ${seconds(started)}`
            );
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
        void this.queueRefresh(part);
    }
    /**
     * One list at a time bounds the memory a refresh needs beside the shown
     * lists. The returned promise settles once the download is staged or
     * failed; saving it goes on in the queue.
     */
    private queueRefresh(part: string) {
        const running = this.refreshing.get(part);
        if (running) return running;
        let downloaded!: () => void;
        const fetched = new Promise<void>((resolve) => {
            downloaded = resolve;
        });
        this.refreshes = this.refreshes.then(() =>
            this.refresh(part, downloaded)
        );
        this.refreshing.set(part, fetched);
        void fetched.then(() => {
            if (this.refreshing.get(part) !== fetched) return;
            this.refreshing.delete(part);
            this.changed();
        });
        this.changed();
        return fetched;
    }
    private async refresh(part: string, downloaded: () => void) {
        const signal = this.closed.signal;
        const started = Date.now();
        try {
            if (signal.aborted) return;
            this.log.info(
                'lists',
                `${this.name(part)}: downloading a newer list`
            );
            let rows: Row[] | undefined = await this.download(part, signal);
            if (signal.aborted) return;
            let entry: CatalogEntry | undefined = { rows, savedAt: this.now() };
            this.failures.delete(part);
            this.staged.set(part, entry);
            this.log.info(
                'lists',
                `${this.name(part)}: ${entries(rows)} updated in ${seconds(started)}`
            );
            downloaded();
            this.changed();
            const saving = this.save(part, entry);
            // Only the maps and the save hold the list while it is saved, so
            // leaving the source frees it at once, not when this resumes.
            rows = undefined;
            entry = undefined;
            await saving;
        } catch (error) {
            // The shown list stays; its header names the failure.
            if (!signal.aborted) this.fail(part, error, started);
        } finally {
            downloaded();
        }
    }
    private fail(part: string, error: unknown, started: number) {
        this.failures.set(part, failureOf(error, this.now()));
        if (exceedsSizeLimit(error)) this.refused.set(part, error);
        this.log.warn(
            'lists',
            `${this.name(part)}: download failed after ${seconds(started)}: ${describeError(error)}`
        );
        this.changed();
    }
    private save(part: string, entry: CatalogEntry) {
        if (!this.cache) {
            this.unsaved.add(part);
            return Promise.resolve(false);
        }
        const started = Date.now();
        const departure = this.departure;
        return this.cache.store
            .write(this.source.id, part, this.fingerprint, entry, departure)
            .catch(() => false)
            .then((saved) => {
                // A source the TV left needs no note about its lists.
                if (!saved && departure?.aborted) return false;
                if (saved) {
                    this.unsaved.delete(part);
                    this.log.info(
                        'lists',
                        `${this.name(part)}: saved on this TV in ${seconds(started)}`
                    );
                } else {
                    this.unsaved.add(part);
                    this.log.warn(
                        'lists',
                        `${this.name(part)}: not saved on this TV; the next start downloads it again`
                    );
                }
                this.changed();
                return saved;
            });
    }
}
