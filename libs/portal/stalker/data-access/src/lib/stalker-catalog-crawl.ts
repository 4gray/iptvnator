/**
 * Gentle, resumable crawl of a server-paginated Stalker catalog.
 *
 * Portals rate-limit and some ban a MAC that pages too eagerly: parallel
 * page requests are a known way to earn `429` followed by "Authorization
 * failed". So this walks ONE page at a time with a pause and jitter between
 * requests, stops at once on a refusal instead of retrying into a ban, and
 * reports the next page so a later run can continue where this one ended.
 *
 * Transport-agnostic on purpose: the caller supplies `fetchPage`, which keeps
 * the session, repair and request-routing rules in the Stalker request layer.
 */

export interface StalkerCatalogCrawlPage<Row> {
    rows: Row[];
    /** `total_items` when the portal reports a usable one. */
    totalItems: number | null;
}

export interface StalkerCatalogCrawlProgress {
    /** The page that was just stored. */
    page: number;
    loaded: number;
    total: number | null;
}

export type StalkerCatalogCrawlStatus =
    /** Every page was read. */
    | 'complete'
    /** The caller aborted; `nextPage` resumes it. */
    | 'aborted'
    /** The portal refused (auth failure, rate limit). Do not retry soon. */
    | 'refused'
    /** A page kept failing for another reason. */
    | 'failed';

export interface StalkerCatalogCrawlResult {
    status: StalkerCatalogCrawlStatus;
    /** First page a resumed crawl should request. */
    nextPage: number;
    loaded: number;
    total: number | null;
    error?: unknown;
}

export interface StalkerCatalogCrawlOptions<Row> {
    fetchPage: (
        page: number,
        signal: AbortSignal
    ) => Promise<StalkerCatalogCrawlPage<Row>>;
    /** Stable provider id; rows without one are dropped. */
    rowId: (row: Row) => string | null;
    /** Persists the new rows of one page before the next is requested. */
    onPage: (
        rows: Row[],
        progress: StalkerCatalogCrawlProgress
    ) => void | Promise<void>;
    signal: AbortSignal;
    /** 1-based page to start from; a resumed crawl passes `nextPage`. */
    startPage?: number;
    /** Rows stored by earlier runs, for progress only. */
    alreadyLoaded?: number;
    /** True for a refusal that must end the crawl (auth failure, 429). */
    isRefusal?: (error: unknown) => boolean;
    /** While true the crawl idles, e.g. during playback. */
    isPaused?: () => boolean;
    maxItems?: number;
    delayMs?: number;
    jitterMs?: number;
    retryDelayMs?: number;
    pausePollMs?: number;
    /** Test seams. */
    wait?: (ms: number, signal: AbortSignal) => Promise<void>;
    random?: () => number;
}

export const STALKER_CATALOG_CRAWL_DELAY_MS = 900;
export const STALKER_CATALOG_CRAWL_JITTER_MS = 400;
export const STALKER_CATALOG_CRAWL_RETRY_DELAY_MS = 5_000;
export const STALKER_CATALOG_CRAWL_PAUSE_POLL_MS = 2_000;
export const STALKER_CATALOG_CRAWL_MAX_ITEMS = 250_000;
/** One retry per page: a second failure is not a blip. */
const PAGE_ATTEMPTS = 2;

type PageOutcome<Row> =
    | { kind: 'page'; page: StalkerCatalogCrawlPage<Row> }
    | { kind: 'refused' | 'failed'; error: unknown };

class CrawlAborted extends Error {}

function abortableWait(ms: number, signal: AbortSignal): Promise<void> {
    return new Promise((resolve, reject) => {
        if (signal.aborted) {
            reject(new CrawlAborted());
            return;
        }
        const onAbort = () => {
            clearTimeout(timer);
            reject(new CrawlAborted());
        };
        const timer = setTimeout(() => {
            signal.removeEventListener('abort', onAbort);
            resolve();
        }, ms);
        signal.addEventListener('abort', onAbort, { once: true });
    });
}

function isAbort(error: unknown, signal: AbortSignal): boolean {
    return (
        signal.aborted ||
        error instanceof CrawlAborted ||
        (error as { name?: unknown } | null)?.name === 'AbortError'
    );
}

class StalkerCatalogCrawl<Row> {
    private readonly seen = new Set<string>();
    private readonly wait: (ms: number, signal: AbortSignal) => Promise<void>;
    private readonly random: () => number;
    private loaded: number;
    private total: number | null = null;
    private page: number;

    constructor(private readonly options: StalkerCatalogCrawlOptions<Row>) {
        this.wait = options.wait ?? abortableWait;
        this.random = options.random ?? Math.random;
        this.loaded = options.alreadyLoaded ?? 0;
        this.page = Math.max(1, Math.floor(options.startPage ?? 1));
    }

    async run(): Promise<StalkerCatalogCrawlResult> {
        try {
            return await this.walk();
        } catch (error) {
            if (isAbort(error, this.options.signal)) {
                return this.result('aborted');
            }
            return this.result('failed', error);
        }
    }

    private async walk(): Promise<StalkerCatalogCrawlResult> {
        const maxItems =
            this.options.maxItems ?? STALKER_CATALOG_CRAWL_MAX_ITEMS;
        let isFirstRequest = true;
        while (this.loaded < maxItems) {
            await this.idleWhilePaused();
            if (!isFirstRequest) {
                await this.wait(this.pauseBetweenPages(), this.options.signal);
            }
            isFirstRequest = false;

            const outcome = await this.fetchWithRetry();
            if (outcome.kind !== 'page') {
                return this.result(outcome.kind, outcome.error);
            }
            if (!(await this.store(outcome.page))) {
                return this.result('complete');
            }
            this.page += 1;
            if (this.total !== null && this.loaded >= this.total) {
                return this.result('complete');
            }
        }
        return this.result('complete');
    }

    /** Stores the page's new rows; false when the catalog has ended. */
    private async store(page: StalkerCatalogCrawlPage<Row>): Promise<boolean> {
        this.total = page.totalItems ?? this.total;
        const fresh: Row[] = [];
        for (const row of page.rows) {
            const id = this.options.rowId(row);
            if (id !== null && !this.seen.has(id)) {
                this.seen.add(id);
                fresh.push(row);
            }
        }
        // An empty page, or a portal that ignores `p` and repeats rows:
        // either way there is nothing further to read.
        if (fresh.length === 0) {
            return false;
        }
        this.loaded += fresh.length;
        await this.options.onPage(fresh, {
            page: this.page,
            loaded: this.loaded,
            total: this.total,
        });
        return true;
    }

    private async fetchWithRetry(): Promise<PageOutcome<Row>> {
        const { signal, isRefusal, fetchPage } = this.options;
        let lastError: unknown;
        for (let attempt = 1; attempt <= PAGE_ATTEMPTS; attempt++) {
            try {
                return {
                    kind: 'page',
                    page: await fetchPage(this.page, signal),
                };
            } catch (error) {
                if (isAbort(error, signal)) {
                    throw new CrawlAborted();
                }
                if (isRefusal?.(error)) {
                    return { kind: 'refused', error };
                }
                lastError = error;
                if (attempt < PAGE_ATTEMPTS) {
                    await this.wait(
                        this.options.retryDelayMs ??
                            STALKER_CATALOG_CRAWL_RETRY_DELAY_MS,
                        signal
                    );
                }
            }
        }
        return { kind: 'failed', error: lastError };
    }

    private async idleWhilePaused(): Promise<void> {
        const { isPaused, signal } = this.options;
        while (isPaused?.()) {
            await this.wait(
                this.options.pausePollMs ?? STALKER_CATALOG_CRAWL_PAUSE_POLL_MS,
                signal
            );
        }
        if (signal.aborted) {
            throw new CrawlAborted();
        }
    }

    private pauseBetweenPages(): number {
        const delay = this.options.delayMs ?? STALKER_CATALOG_CRAWL_DELAY_MS;
        const jitter = this.options.jitterMs ?? STALKER_CATALOG_CRAWL_JITTER_MS;
        return delay + Math.round(this.random() * jitter);
    }

    private result(
        status: StalkerCatalogCrawlStatus,
        error?: unknown
    ): StalkerCatalogCrawlResult {
        return {
            status,
            nextPage: this.page,
            loaded: this.loaded,
            total: this.total,
            ...(error === undefined ? {} : { error }),
        };
    }
}

export function crawlStalkerCatalog<Row>(
    options: StalkerCatalogCrawlOptions<Row>
): Promise<StalkerCatalogCrawlResult> {
    return new StalkerCatalogCrawl(options).run();
}
