import {
    XtreamClient,
    xtreamCatalogTimestamp,
    resolveXtreamVodPlaybackSource,
} from '@iptvnator/portal/xtream/client';
import {
    Catalog,
    type CategoryProjection,
    tvCatalogPageSize,
    CatalogSort,
    Kind,
    Media,
    type LivePlaybackVariant,
    Source,
    ProviderClient,
    rows,
    text,
    artwork,
    identity,
    withSeriesContext,
} from '@iptvnator/tv/util';
import type { XtreamVodDetails } from '@iptvnator/shared/interfaces';
import type { ProviderGateway } from './gateway';
import { validList, type CatalogCache } from './catalog-cache';
import { CatalogLists } from './catalog-lists';
import { defaultCatalogCache } from './catalog-store';
import { tvLog } from './tv-log';
import { XtreamCatalogOrder } from './xtream-order';
import { slimXtreamRows } from './xtream-rows';
import { resolveXtreamEpisode } from './xtream-episode';

/** The whole list behind a kind; episodes come from their series. */
const listOf = (kind: Kind) =>
    kind === 'movie' ? 'vod' : kind === 'episode' ? undefined : kind;

// Account formats express global permission, not per-channel availability.
// Match Desktop's Auto priority without offering unknown suffixes.
function supportedLiveFormats(advertised: unknown) {
    const formats = Array.isArray(advertised)
        ? advertised
              .filter((format) => typeof format === 'string')
              .map((format) => format.trim().toLowerCase())
        : [];
    return (['m3u8', 'ts'] as const).filter((format) =>
        formats.includes(format)
    );
}

export class XtreamProvider implements ProviderClient {
    readonly capabilities = {
        live: true,
        movies: true,
        series: true,
        epg: true,
    };
    private client: XtreamClient;
    private lists: CatalogLists;
    private order = new XtreamCatalogOrder();
    private readonly pageSize = tvCatalogPageSize();
    constructor(
        private source: Source,
        transport: ProviderGateway,
        cache: CatalogCache | undefined = defaultCatalogCache()
    ) {
        this.client = new XtreamClient(source, (params, signal) =>
            transport.request(source, 'xtream', params, signal)
        );
        this.lists = new CatalogLists(
            source,
            async (type, signal) =>
                slimXtreamRows(
                    validList(
                        await this.client.request(
                            type === 'series'
                                ? 'get_series'
                                : `get_${type}_streams`,
                            {},
                            signal
                        )
                    )
                ),
            cache
        );
        // An adopted list replaces the one an order was built from; let that go.
        this.lists.watch(() =>
            this.order.retain((type) => this.lists.peek(type))
        );
    }
    async connect(signal: AbortSignal) {
        await this.client.account(signal);
        return this.source;
    }
    revision(kind: Kind) {
        return this.lists.revision(kind === 'movie' ? 'vod' : kind);
    }
    sync(kind: Kind) {
        const part = listOf(kind);
        return part ? this.lists.sync(part) : undefined;
    }
    update(kind: Kind) {
        const part = listOf(kind);
        return part ? this.lists.update(part) : Promise.resolve(false);
    }
    forgetRefusal(kind: Kind) {
        const part = listOf(kind);
        if (part) this.lists.forgetRefusal(part);
    }
    watch(listener: () => void) {
        return this.lists.watch(listener);
    }
    /**
     * Categories are asked for with every page, so labels stay current. When
     * the provider fails them, a stored list still opens with the categories
     * it answered last, or none. Editing requires a fresh inventory.
     */
    private async categories(
        type: string,
        signal: AbortSignal,
        forEditor = false
    ) {
        const key = `${type}:categories`;
        try {
            // A page or an error object is no answer: only a list replaces the last one.
            if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
            const value = validList(
                await this.client.request(`get_${type}_categories`, {}, signal)
            );
            if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
            this.lists.remember(key, value);
            return value;
        } catch (error) {
            if (signal.aborted || forEditor) throw error;
            const kept = this.lists.recall(key);
            tvLog().warn(
                'lists',
                `Xtream ${type} categories did not load; showing ${kept ? 'the last ones received' : 'none'}`
            );
            return kept ?? [];
        }
    }
    async catalogCategories(kind: Kind, signal: AbortSignal) {
        const type = listOf(kind);
        if (!type) return [];
        return rows(await this.categories(type, signal, true)).map((r) => ({
            id: text(r.category_id),
            name: text(r.category_name),
        }));
    }
    media(
        raw: Record<string, unknown>,
        kind: Kind,
        categoryName?: string
    ): Media {
        const providerId = text(
            kind === 'series' ? raw.series_id : (raw.stream_id ?? raw.id)
        );
        return {
            id: identity(this.source, kind, providerId),
            sourceId: this.source.id,
            providerId,
            kind,
            title: text(raw.name ?? raw.title),
            addedAt: xtreamCatalogTimestamp(raw, kind === 'series'),
            poster: artwork(raw.stream_icon ?? raw.cover),
            category: text(raw.category_id),
            categoryName,
            backdrop: artwork(
                Array.isArray(raw.backdrop_path)
                    ? raw.backdrop_path[0]
                    : raw.backdrop_path
            ),
            description: text(raw.plot ?? raw.description),
            year: text(raw.year ?? raw.releaseDate),
            raw,
        };
    }
    async catalog(
        kind: Kind,
        category: string,
        page: number,
        query: string,
        signal: AbortSignal,
        sort: CatalogSort = 'recent',
        selection?: CategoryProjection
    ): Promise<Catalog> {
        const type = kind === 'movie' ? 'vod' : kind;
        // A first page may adopt a list refreshed in the background; later pages keep theirs.
        const [data, categoryRows] = await Promise.all([
            this.lists.get(type, page === 0, signal),
            this.categories(type, signal),
        ]);
        const categories = rows(categoryRows)
            .map((r) => ({
                id: text(r.category_id),
                name: text(r.category_name),
            }))
            .filter((c) => !selection || selection.allows(c.id));
        const sorted = await this.order.rows(
            type,
            data,
            { kind, category, query, sort, selection },
            signal,
            () => !signal.aborted && this.lists.peek(type) === data
        );
        const categoryNames = new Map(categories.map((c) => [c.id, c.name]));
        return {
            items: sorted
                .slice(page * this.pageSize, (page + 1) * this.pageSize)
                .map((raw) =>
                    this.media(
                        raw,
                        kind,
                        categoryNames.get(text(raw.category_id))
                    )
                ),
            total: sorted.length,
            pageSize: this.pageSize,
            page,
            categories,
        };
    }
    async details(item: Media, signal: AbortSignal): Promise<Media> {
        if (item.kind === 'episode') return item;
        const result = (await this.client.request(
            item.kind === 'series' ? 'get_series_info' : 'get_vod_info',
            {
                [item.kind === 'series' ? 'series_id' : 'vod_id']:
                    item.providerId,
            },
            signal
        )) as Record<string, unknown>;
        const info = (result.info ?? {}) as Record<string, unknown>;
        return {
            ...item,
            raw: { ...item.raw, details: result },
            description:
                text(info.plot) || text(info.description) || item.description,
            year: text(info.releasedate ?? info.releaseDate),
            poster: artwork(info.movie_image ?? info.cover) ?? item.poster,
            backdrop: artwork(
                Array.isArray(info.backdrop_path)
                    ? info.backdrop_path[0]
                    : info.backdrop_path
            ),
        };
    }
    async episodes(item: Media, signal: AbortSignal): Promise<Media[]> {
        const detail = item.raw.details
            ? item
            : await this.details(item, signal);
        const data = detail.raw.details as {
            episodes?: Record<string, unknown>;
        };
        const result: Media[] = [];
        Object.keys(data.episodes ?? {}).forEach((season) =>
            rows(data.episodes?.[season]).forEach((r) => {
                const providerId = text(r.id);
                const info = (r.info ?? {}) as Record<string, unknown>;
                result.push(
                    withSeriesContext(
                        {
                            ...this.media(r, 'episode'),
                            id: identity(
                                this.source,
                                'episode',
                                `${item.providerId}:${season}:${providerId}`
                            ),
                            providerId,
                            parentId: item.id,
                            seriesTitle: item.title,
                            seriesYear: item.year,
                            poster: detail.poster || item.poster,
                            episodeStill: artwork(info.movie_image),
                            description: text(info.plot ?? info.description),
                            backdrop: detail.backdrop,
                            season: Number(r.season ?? season),
                            episode: Number(r.episode_num),
                            title: text(r.title) || `Episode ${r.episode_num}`,
                            raw: r,
                        },
                        detail
                    )
                );
            })
        );
        return result;
    }
    async epg(item: Media, signal: AbortSignal) {
        return (await this.client.epg(item.providerId, signal)).map((p) => ({
            title: p.title,
            description: p.description,
            start: Date.parse(p.start),
            end: Date.parse(p.stop),
        }));
    }
    async resolve(item: Media, signal: AbortSignal) {
        if (item.kind === 'live') {
            const supported = supportedLiveFormats(this.client.formats);
            const preferred = supported[0] ?? 'm3u8';
            const variants: LivePlaybackVariant[] = supported.map((format) => ({
                format,
                url: this.client.stream('live', item.providerId, format),
            }));
            return {
                url: this.client.stream('live', item.providerId, preferred),
                // A single advertised HLS URL still permits same-source recovery.
                // A guessed default never does.
                ...(supported.includes('m3u8')
                    ? { liveVariants: variants }
                    : {}),
            };
        }
        if (item.kind === 'episode') {
            const media = await resolveXtreamEpisode(
                this.source,
                item,
                signal,
                (parent) => this.episodes(parent, signal)
            );
            return {
                url: this.client.stream(
                    'series',
                    media.providerId,
                    text(media.raw.container_extension)
                ),
                ...(media === item ? {} : { media }),
            };
        }
        let source =
            resolveXtreamVodPlaybackSource(
                item.raw.details as XtreamVodDetails
            ) ??
            resolveXtreamVodPlaybackSource({
                movie_data: item.raw,
            } as unknown as XtreamVodDetails);
        if (!source) {
            const detail = await this.details(item, signal);
            source = resolveXtreamVodPlaybackSource(
                detail.raw.details as XtreamVodDetails
            );
        }
        if (!source)
            throw new Error(
                'This movie has no complete stream ID and file extension or direct address.'
            );
        return {
            url:
                source.directSource ??
                this.client.stream(
                    'movie',
                    source.streamId,
                    source.containerExtension
                ),
        };
    }
    dispose() {
        this.lists.dispose();
        this.order.clear();
    }
}
