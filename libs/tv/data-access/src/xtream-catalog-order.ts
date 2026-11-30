import { xtreamCatalogTimestamp } from '@iptvnator/portal/xtream/client';
import {
    catalogTitleMatcher,
    sortCatalog,
    text,
    type CatalogSort,
    type Kind,
} from '@iptvnator/tv/util';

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

type CatalogRow = Record<string, unknown>;

export class XtreamCatalogOrder {
    private readonly enabled = isCatalogOrderCacheEnabled();
    private cached?: { key: string; data: CatalogRow[]; rows: CatalogRow[] };

    rows(
        data: CatalogRow[],
        kind: Kind,
        category: string,
        query: string,
        sort: CatalogSort,
        cacheable: boolean
    ): CatalogRow[] {
        const order = kind === 'live' ? 'provider' : sort;
        const key = JSON.stringify([kind, category, query, order]);
        if (this.cached?.data === data && this.cached.key === key)
            return this.cached.rows;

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
        const rows = sortCatalog(matching, order).map(({ raw }) => raw);
        if (this.enabled && cacheable) this.cached = { key, data, rows };
        return rows;
    }

    clear() {
        this.cached = undefined;
    }
}
