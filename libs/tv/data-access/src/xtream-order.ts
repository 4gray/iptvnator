import { xtreamCatalogTimestamp } from '@iptvnator/portal/xtream/client';
import {
    CatalogSort,
    Kind,
    catalogTitleMatcher,
    sortCatalog,
    text,
} from '@iptvnator/tv/util';

type Row = Record<string, unknown>;

function isCatalogOrderCacheEnabled(): boolean {
    try {
        return (
            typeof window === 'undefined' ||
            window.localStorage.getItem(
                'iptvnator.tv.disableXtreamCatalogOrderCache'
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
    rows(
        type: string,
        data: Row[],
        filter: {
            kind: Kind;
            category: string;
            query: string;
            sort: CatalogSort;
        },
        keep: () => boolean
    ) {
        const { kind, category, query } = filter;
        const order = kind === 'live' ? 'provider' : filter.sort;
        const key = JSON.stringify([kind, category, query, order]);
        const cached = this.orders.get(type);
        if (cached?.data === data && cached.key === key) return cached.order;
        const matchesTitle = catalogTitleMatcher(query);
        const matching = [];
        for (const raw of data) {
            if (category && text(raw.category_id) !== category) continue;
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
        const sorted = sortCatalog(matching, order).map(({ raw }) => raw);
        if (this.reuse && keep())
            this.orders.set(type, { key, data, order: sorted });
        return sorted;
    }
    clear() {
        this.orders.clear();
    }
    /** Forgets orders of lists no longer shown, so a replaced list can be freed. */
    retain(current: (type: string) => Row[] | undefined) {
        this.orders.forEach((entry, type) => {
            if (entry.data !== current(type)) this.orders.delete(type);
        });
    }
}
