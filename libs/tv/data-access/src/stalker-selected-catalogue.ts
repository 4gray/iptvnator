import { normalizeStalkerDate } from '@iptvnator/shared/interfaces';
import {
    sortCatalog,
    type CatalogSort,
    type Category,
    type Kind,
    type Media,
    type CategoryProjection,
} from '@iptvnator/tv/util';
import { ProviderUnavailableError } from './gateway';
type Row = Record<string, unknown>;
type Params = Record<string, string | number>;
type Send = (params: Params, signal: AbortSignal) => Promise<unknown>;
const MAX_ROWS = 4000;
const MAX_CALLS = 64;
const MAX_GROUPS = 16;
const MAX_PAGE = 1000;
const MAX_DURATION_MS = 20_000;
const unavailable = () =>
    new ProviderUnavailableError(
        'This Stalker portal cannot safely combine these selected categories. Try a single verified category or change the sort. Stalker category editing is not available yet.',
        false
    );
const aborted = (signal: AbortSignal) => {
    if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
};
function key(value: unknown): string {
    if (value == null) return '';
    if (typeof value === 'string' || Number.isSafeInteger(value))
        return String(value);
    throw unavailable();
}
function idOf(row: Row) {
    // Match media() exactly. An invalid primary ID cannot be skipped here
    // because playback and the grid would use that same invalid value.
    for (const value of [row.id, row.stream_id, row.movie_id]) {
        const id = key(value);
        if (id.trim()) return id;
    }
    throw unavailable();
}
function categoryOf(row: Row, kind: Kind) {
    const primary =
        kind === 'live' ? key(row.tv_genre_id) : key(row.category_id);
    const secondary = kind === 'live' ? key(row.category_id) : '';
    if (primary && secondary && primary !== secondary) throw unavailable();
    return primary || secondary;
}
function integer(value: unknown) {
    if (
        typeof value !== 'number' &&
        (typeof value !== 'string' || !/^\d+$/.test(value))
    )
        throw unavailable();
    const n = Number(value);
    if (!Number.isSafeInteger(n) || n < 0) throw unavailable();
    return n;
}
function readPage(response: unknown) {
    const js = (response as { js?: unknown })?.js as {
        data?: unknown;
        total_items?: unknown;
        max_page_items?: unknown;
    };
    if (
        !js ||
        !Array.isArray(js.data) ||
        !js.data.every((r) => r && typeof r === 'object' && !Array.isArray(r))
    )
        throw unavailable();
    const total = integer(js.total_items),
        pageSize = integer(js.max_page_items);
    if (pageSize < 1 || pageSize > MAX_PAGE || total > MAX_ROWS)
        throw unavailable();
    return { data: js.data as Row[], total, pageSize };
}
function providerParams(
    kind: Kind,
    category: string,
    query: string,
    sort: CatalogSort,
    page: number
): Params {
    const type = kind === 'live' ? 'itv' : kind === 'movie' ? 'vod' : 'series';
    return {
        type,
        action: 'get_ordered_list',
        category,
        genre: kind === 'movie' ? '0' : category,
        search: query,
        p: page,
        ...(kind !== 'live' && sort !== 'provider'
            ? { sortby: sort === 'recent' ? 'added' : 'name' }
            : {}),
    };
}
function dateOf(row: Row) {
    const value = row.added ?? row.created_at ?? row.last_modified;
    if (typeof value !== 'string' && typeof value !== 'number') return;
    const text = String(value).trim();
    if (/^\d+$/.test(text)) {
        const epoch = Number(text);
        if (!Number.isSafeInteger(epoch) || epoch <= 0) return;
        if (!Number.isFinite(new Date(epoch).getTime())) return;
        return Date.parse(normalizeStalkerDate(epoch));
    }
    // Date.parse treats "0" as a year and silently rolls over e.g. February 31.
    const day = /^\d{4}-\d{2}-\d{2}(?=$|[T ])/.exec(text)?.[0];
    if (
        !day ||
        !Number.isFinite(Date.parse(text)) ||
        !Number.isFinite(Date.parse(day)) ||
        new Date(day).toISOString().slice(0, 10) !== day
    )
        return;
    return Date.parse(normalizeStalkerDate(text));
}
type Result = {
    key: string;
    categories: Category[];
    items: Media[];
    created: number;
};
type Job = {
    kind: Kind;
    category: string;
    query: string;
    sort: CatalogSort;
    selection: CategoryProjection;
};
export class StalkerSelectedCatalogue {
    private cache = new Map<Kind, Result>();
    private revisions = new Map<Kind, number>();
    private runs = new Map<Kind, number>();
    constructor(
        private send: Send,
        private inventory: (
            kind: Kind,
            signal: AbortSignal
        ) => Promise<Category[]>,
        private media: (row: Row, kind: Kind, categoryName?: string) => Media,
        private pageSize: number
    ) {}
    revision(kind: Kind) {
        return this.revisions.get(kind) ?? 0;
    }
    clear() {
        this.cache.clear();
        this.revisions.clear();
        this.runs.clear();
    }
    async page(job: Job, page: number, signal: AbortSignal) {
        aborted(signal);
        const key = JSON.stringify([
            job.kind,
            job.category,
            job.query,
            job.sort,
            job.selection.fence,
        ]);
        const generation = (this.runs.get(job.kind) ?? 0) + 1;
        this.runs.set(job.kind, generation);
        const cached = this.cache.get(job.kind);
        // An append owns the whole snapshot, including its category inventory.
        const result =
            page && cached?.key === key
                ? cached
                : await boundedCollect(signal, (owned) =>
                      this.snapshot(job, key, cached, owned)
                  );
        aborted(signal);
        if (this.runs.get(job.kind) !== generation)
            throw new DOMException('Aborted', 'AbortError');
        if (result !== cached) {
            this.cache.set(job.kind, result);
            this.revisions.set(job.kind, this.revision(job.kind) + 1);
            this.trim(job.kind);
        }
        return {
            items: result.items.slice(
                page * this.pageSize,
                (page + 1) * this.pageSize
            ),
            total: result.items.length,
            page,
            pageSize: this.pageSize,
            categories: result.categories,
        };
    }
    private async snapshot(
        job: Job,
        key: string,
        cached: Result | undefined,
        signal: AbortSignal
    ) {
        const categories = Array.from(
            new Map(
                (await this.inventory(job.kind, signal))
                    .filter(
                        (c) =>
                            c.id && c.id !== '*' && job.selection.allows(c.id)
                    )
                    .map((c) => [c.id, c])
            ).values()
        );
        const wanted = job.category
            ? categories.filter((c) => c.id === job.category)
            : categories;
        if (wanted.length > MAX_GROUPS) throw unavailable();
        if (
            cached?.key === key &&
            Date.now() - cached.created <= 60_000 &&
            JSON.stringify(cached.categories) === JSON.stringify(categories)
        )
            return cached;
        const items = await this.collect(job, wanted, signal);
        return { key, items, categories, created: Date.now() };
    }
    private trim(keep: Kind) {
        let count = Array.from(this.cache.values()).reduce(
            (sum, c) => sum + c.items.length,
            0
        );
        for (const [kind, c] of this.cache) {
            if (count <= MAX_ROWS) break;
            if (kind === keep) continue;
            count -= c.items.length;
            this.cache.delete(kind);
        }
    }
    private async collect(
        job: Job,
        categories: Category[],
        signal: AbortSignal
    ) {
        const unique = new Map<string, Media>();
        const budget = { calls: 0, rows: 0 };
        for (const category of categories) {
            const rows = await this.readGroup(job, category.id, budget, signal);
            for (const row of rows) {
                const id = idOf(row);
                if (!unique.has(id))
                    unique.set(id, {
                        ...this.media(row, job.kind, category.name),
                        category: category.id,
                        addedAt: dateOf(row),
                    });
            }
        }
        const items = Array.from(unique.values());
        // For one category preserve portal order. Cross-category title/recent
        // requires an explicit stable merge; no fabricated missing timestamp.
        if (
            categories.length <= 1 ||
            job.sort === 'provider' ||
            job.kind === 'live'
        )
            return items;
        if (
            job.sort === 'recent' &&
            items.some((item) => item.addedAt === undefined)
        )
            throw unavailable();
        return sortCatalog(items, job.sort);
    }
    private async readGroup(
        job: Job,
        category: string,
        budget: { calls: number; rows: number },
        signal: AbortSignal
    ) {
        let total: number | undefined, pageSize: number | undefined;
        const items: Row[] = [];
        const seen = new Set<string>();
        for (let p = 1; ; p++) {
            aborted(signal);
            if (++budget.calls > MAX_CALLS) throw unavailable();
            const response = readPage(
                await this.send(
                    providerParams(job.kind, category, job.query, job.sort, p),
                    signal
                )
            );
            aborted(signal);
            if (total === undefined) {
                total = response.total;
                pageSize = response.pageSize;
                if (total + budget.rows > MAX_ROWS) throw unavailable();
            }
            if (
                response.total !== total ||
                response.pageSize !== pageSize ||
                response.data.length !==
                    Math.min(response.pageSize, total - items.length)
            )
                throw unavailable();
            for (const row of response.data) {
                const id = idOf(row);
                // No category inference from the requested ID: prove membership
                // in the raw response and detect a repeated/misreported page.
                if (categoryOf(row, job.kind) !== category || seen.has(id))
                    throw unavailable();
                seen.add(id);
                items.push(row);
            }
            budget.rows += response.data.length;
            if (items.length === total) return items;
        }
    }
}

async function boundedCollect<T>(
    signal: AbortSignal,
    load: (owned: AbortSignal) => Promise<T>
) {
    aborted(signal);
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let cancel: () => void = () => undefined;
    const stopped = new Promise<never>((_resolve, reject) => {
        cancel = () => {
            controller.abort();
            reject(new DOMException('Aborted', 'AbortError'));
        };
        signal.addEventListener('abort', cancel);
        timer = setTimeout(() => {
            controller.abort();
            reject(unavailable());
        }, MAX_DURATION_MS);
    });
    try {
        return await Promise.race([load(controller.signal), stopped]);
    } finally {
        clearTimeout(timer);
        signal.removeEventListener('abort', cancel);
    }
}
