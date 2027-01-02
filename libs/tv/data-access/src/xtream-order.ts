import { tvStorageKey } from '@iptvnator/tv/util';
import { xtreamCatalogTimestamp } from '@iptvnator/portal/xtream/client';
import {
    CatalogSort,
    type CategoryProjection,
    Kind,
    catalogTitleMatcher,
    sortCatalog,
    text,
} from '@iptvnator/tv/util';
import { SearchTitleScan, type SearchTitleMemo } from './search-title-memo';

type Row = Record<string, unknown>;
function matchesCategory(
    row: Row,
    category: string,
    selection?: CategoryProjection
) {
    const id = text(row.category_id);
    return (
        (!selection || selection.allows(id)) && (!category || id === category)
    );
}
const CATALOG_ORDER_CACHE_KILL_SWITCH =
    'iptvnator.tv.disableXtreamCatalogOrderCache';

function isCatalogOrderCacheEnabled(): boolean {
    try {
        return (
            typeof window === 'undefined' ||
            window.localStorage.getItem(
                tvStorageKey(CATALOG_ORDER_CACHE_KILL_SWITCH)
            ) !== '1'
        );
    } catch {
        return true;
    }
}

/**
 * Matching Xtream rows in display order. One order of row references is kept
 * per list type, so Home's three rails do not discard each other's order.
 */
export class XtreamCatalogOrder {
    private readonly reuse = isCatalogOrderCacheEnabled();
    private orders = new Map<
        string,
        { key: string; data: Row[]; order: Row[] }
    >();
    private searchMemo?: SearchTitleMemo;
    private searchRun = 0;
    private searchType?: string;

    async rows(
        type: string,
        data: Row[],
        filter: {
            kind: Kind;
            category: string;
            query: string;
            sort: CatalogSort;
            selection?: CategoryProjection;
        },
        signal: AbortSignal,
        keep: () => boolean
    ) {
        const check = () => {
            if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
        };
        check();
        const { kind, category, query, selection } = filter;
        const order = kind === 'live' ? 'provider' : filter.sort;
        // Only the latest nonempty search may publish its staged titles; empty
        // Home requests for other lists must not displace this memo.
        let run: number | undefined;
        if (query) {
            this.searchType = type;
            run = ++this.searchRun;
        } else if (this.searchType === type) this.searchRun++;
        const key = JSON.stringify([
            kind,
            category,
            query,
            order,
            selection?.scope,
            selection?.fence,
        ]);
        const cached = this.cachedOrder(type, data, key, query, keep);
        if (cached) return cached;
        const scan = this.scanFor(type, data, query);
        const matchesTitle = catalogTitleMatcher(
            query,
            scan ? (title) => scan.normalize(title) : undefined
        );
        const matching = [];
        let sliceStarted = Date.now();
        for (let i = 0; i < data.length; i++) {
            // Bound work between task yields, especially on older/slower TVs.
            // With rollback, keep the original 1024-row cadence.
            if (
                i &&
                (i % 1024 === 0 ||
                    (this.reuse &&
                        i % 128 === 0 &&
                        Date.now() - sliceStarted >= 12))
            ) {
                await new Promise<void>((resolve) => setTimeout(resolve, 0));
                check();
                sliceStarted = Date.now();
            }
            const raw = data[i];
            if (!matchesCategory(raw, category, selection)) continue;
            const title = text(raw.name ?? raw.title);
            if (!matchesTitle(title)) continue;
            matching.push({
                raw,
                title,
                addedAt:
                    order === 'recent'
                        ? xtreamCatalogTimestamp(raw, kind === 'series')
                        : undefined,
            });
        }
        check();
        const sorted = sortCatalog(matching, order).map(({ raw }) => raw);
        check();
        this.rememberOrder(type, data, key, sorted, scan, run, keep);
        return sorted;
    }
    private cachedOrder(
        type: string,
        data: Row[],
        key: string,
        query: string,
        keep: () => boolean
    ) {
        const cached = this.orders.get(type);
        const memo = this.searchMemo;
        if (cached?.data !== data || cached.key !== key) return;
        // A completed search on another cached list also changes the
        // active memo owner. Empty Home pages never displace it.
        if (
            query &&
            memo &&
            (memo.type !== type || memo.data !== data) &&
            keep()
        )
            this.searchMemo = undefined;
        return cached.order;
    }
    private scanFor(type: string, data: Row[], query: string) {
        if (!this.reuse || !query) return;
        const memo = this.searchMemo;
        return new SearchTitleScan(
            memo?.type === type && memo.data === data ? memo : undefined
        );
    }
    private rememberOrder(
        type: string,
        data: Row[],
        key: string,
        sorted: Row[],
        scan: SearchTitleScan | undefined,
        run: number | undefined,
        keep: () => boolean
    ) {
        if (this.reuse && keep()) {
            this.orders.set(type, { key, data, order: sorted });
            if (scan && run === this.searchRun)
                this.searchMemo = scan.commit(type, data);
        }
    }
    clear() {
        this.orders.clear();
        this.searchMemo = undefined;
        this.searchType = undefined;
        this.searchRun++;
    }
    /** Forgets orders of lists no longer shown, so a replaced list can be freed. */
    retain(current: (type: string) => Row[] | undefined) {
        this.orders.forEach((entry, type) => {
            if (entry.data !== current(type)) this.orders.delete(type);
        });
        if (
            this.searchMemo &&
            this.searchMemo.data !== current(this.searchMemo.type)
        ) {
            this.searchMemo = undefined;
            this.searchRun++;
        }
    }
}
