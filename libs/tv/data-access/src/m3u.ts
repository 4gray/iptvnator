import { isLikelyM3uVod } from '@iptvnator/shared/m3u-utils';
import {
    Catalog,
    type CategoryProjection,
    tvCatalogPageSize,
    CatalogSort,
    sortCatalog,
    catalogTitleMatcher,
    Kind,
    Media,
    Source,
    ProviderClient,
    rows,
    text,
    artwork,
    identity,
} from '@iptvnator/tv/util';
import type { ProviderGateway } from './gateway';
import { validList, type CatalogCache } from './catalog-cache';
import { CatalogLists } from './catalog-lists';
import { defaultCatalogCache } from './catalog-store';

const PLAYLIST = 'playlist';

export class M3uProvider implements ProviderClient {
    readonly capabilities = {
        live: true,
        movies: true,
        series: false,
        epg: false,
    };
    private items: Media[] = [];
    private built?: Record<string, unknown>[];
    private lists: CatalogLists;
    private readonly pageSize = tvCatalogPageSize();
    constructor(
        private source: Source,
        transport: ProviderGateway,
        cache: CatalogCache | undefined = defaultCatalogCache()
    ) {
        this.lists = new CatalogLists(
            source,
            async (_part, signal) =>
                validList(
                    (
                        (await transport.request(
                            source,
                            'parse',
                            {},
                            signal
                        )) as {
                            playlist?: { items?: unknown };
                        } | null
                    )?.playlist?.items
                ),
            // A server library playlist is already saved with the source.
            source.m3uItems ? undefined : cache
        );
    }
    async connect(signal: AbortSignal) {
        this.build(
            this.source.m3uItems
                ? rows(this.source.m3uItems)
                : await this.lists.get(PLAYLIST, true, signal)
        );
        return this.source;
    }
    revision() {
        return this.source.m3uItems ? 0 : this.lists.revision(PLAYLIST);
    }
    /** Live channels and movies share one playlist; a server library keeps it. */
    sync(kind: Kind) {
        return this.source.m3uItems || (kind !== 'live' && kind !== 'movie')
            ? undefined
            : this.lists.sync(PLAYLIST);
    }
    update(kind: Kind) {
        return this.sync(kind)
            ? this.lists.update(PLAYLIST)
            : Promise.resolve(false);
    }
    watch(listener: () => void) {
        return this.lists.watch(listener);
    }
    private build(data: Record<string, unknown>[]) {
        if (data === this.built) return;
        this.built = data;
        this.items = data.map((raw) => {
            const url = text(raw.url);
            const kind = isLikelyM3uVod({ url, radio: raw.radio as string })
                ? 'movie'
                : 'live';
            const tvg = (raw.tvg ?? {}) as Record<string, unknown>;
            return {
                id: identity(this.source, kind, url),
                providerId: url,
                sourceId: this.source.id,
                kind,
                title: text(raw.name),
                category: text((raw.group as { title?: string })?.title),
                categoryName: text((raw.group as { title?: string })?.title),
                poster: artwork(tvg.logo),
                raw,
            };
        });
    }
    async catalogCategories(_kind: Kind, signal: AbortSignal) {
        // A URL playlist may have staged newer groups since the last grid visit.
        if (!this.built || !this.source.m3uItems) await this.connect(signal);
        if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
        // M3U selections use exact group identity across live and movie sections.
        return Array.from(new Set(this.items.map((i) => i.category ?? ''))).map(
            (id) => ({
                id,
                name:
                    id === ''
                        ? 'Ungrouped'
                        : id.trim()
                          ? id
                          : 'Blank group (' + id.length + ' spaces)',
            })
        );
    }
    async catalog(
        kind: Kind,
        category: string,
        page: number,
        query: string,
        signal?: AbortSignal,
        sort: CatalogSort = 'recent',
        selection?: CategoryProjection
    ): Promise<Catalog> {
        // A first page may adopt a playlist refreshed in the background.
        if (!page && this.built && !this.source.m3uItems)
            this.build(
                await this.lists.get(
                    PLAYLIST,
                    true,
                    signal ?? new AbortController().signal
                )
            );
        const all = this.items.filter(
            (i) =>
                i.kind === kind &&
                (!selection || selection.allows(i.category ?? ''))
        );
        const categories = Array.from(
            new Set(all.map((i) => i.category ?? '').filter(Boolean))
        ).map((id) => ({ id, name: id }));
        const matchesTitle = catalogTitleMatcher(query);
        const items = all.filter(
            (i) =>
                (!category || i.category === category) && matchesTitle(i.title)
        );
        return {
            items: sortCatalog(
                items,
                kind === 'live' ? 'provider' : sort
            ).slice(page * this.pageSize, (page + 1) * this.pageSize),
            total: items.length,
            pageSize: this.pageSize,
            categories,
            page,
        };
    }
    async details(item: Media) {
        return item;
    }
    async episodes() {
        return [];
    }
    async epg() {
        return [];
    }
    async resolve(item: Media) {
        if (item.raw.drm)
            throw new Error('DRM streams are outside this prototype.');
        return { url: text(item.raw.url) };
    }
    dispose() {
        this.items = [];
        this.built = undefined;
        this.lists.dispose();
    }
}
