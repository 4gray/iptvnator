import {
    XtreamClient,
    xtreamCatalogTimestamp,
    resolveXtreamVodPlaybackSource,
} from '@iptvnator/portal/xtream/client';
import {
    Catalog,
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
    withSeriesContext,
    seriesForEpisode,
    xtreamId,
} from '@iptvnator/tv/util';
import type { XtreamVodDetails } from '@iptvnator/shared/interfaces';
import { FavoritesError } from './favorites-error';
import { savedXtreamFavoriteHints } from './favorites-refs';
import {
    checkXtreamFavoriteRows,
    validateXtreamFavoriteDetails,
    verifyXtreamFavoriteCatalog,
    hydrateXtreamFavoriteEpisode,
    savedXtreamMovieSource,
} from './xtream-favorite-media';
import { ProviderTransport } from './transport';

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

export class XtreamProvider implements ProviderClient {
    readonly capabilities = {
        live: true,
        movies: true,
        series: true,
        epg: true,
    };
    private client: XtreamClient;
    private verifiedFavoriteDetails = new WeakSet<object>();
    private revokedMovieIds = new Set<string>();
    private verifiedEpisodes = new WeakMap<object, object>();
    private seriesProofs = new Map<string, { request: number }>();
    private seriesRequest = 0;
    private detailProofs = new WeakMap<object, object>();
    private catalogs = new Map<string, Record<string, unknown>[]>();
    private readonly reuseCatalogOrder = isCatalogOrderCacheEnabled();
    private sortedRows?: {
        key: string;
        data: Record<string, unknown>[];
        order: Record<string, unknown>[];
    };
    constructor(
        private source: Source,
        transport: ProviderTransport
    ) {
        this.client = new XtreamClient(source, (params, signal) =>
            transport.request(source, 'xtream', params, signal)
        );
    }
    async connect(signal: AbortSignal) {
        await this.client.account(signal);
        return this.source;
    }
    private media(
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
        sort: CatalogSort = 'recent'
    ): Promise<Catalog> {
        const type = kind === 'movie' ? 'vod' : kind;
        let data = this.catalogs.get(type);
        if (!data) {
            data = rows(
                await this.client.request(
                    kind === 'series' ? 'get_series' : `get_${type}_streams`,
                    {},
                    signal
                )
            );
            if (!signal.aborted) this.catalogs.set(type, data);
        }
        const categories = rows(
            await this.client.request(`get_${type}_categories`, {}, signal)
        ).map((r) => ({
            id: text(r.category_id),
            name: text(r.category_name),
        }));
        const order = kind === 'live' ? 'provider' : sort;
        const listKey = JSON.stringify([kind, category, query, order]);
        const cached = this.sortedRows;
        let sorted =
            cached?.data === data && cached.key === listKey
                ? cached.order
                : undefined;
        if (!sorted) {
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
            sorted = sortCatalog(matching, order).map(({ raw }) => raw);
            if (
                this.reuseCatalogOrder &&
                !signal.aborted &&
                this.catalogs.get(type) === data
            )
                this.sortedRows = { key: listKey, data, order: sorted };
        }
        const categoryNames = new Map(categories.map((c) => [c.id, c.name]));
        return {
            items: sorted
                .slice(page * 60, (page + 1) * 60)
                .map((raw) =>
                    this.media(
                        raw,
                        kind,
                        categoryNames.get(text(raw.category_id))
                    )
                ),
            total: sorted.length,
            page,
            categories,
        };
    }
    private async loadDetails(item: Media, signal: AbortSignal) {
        return (await this.client.request(
            item.kind === 'series' ? 'get_series_info' : 'get_vod_info',
            {
                [item.kind === 'series' ? 'series_id' : 'vod_id']:
                    item.providerId,
            },
            signal
        )) as Record<string, unknown>;
    }

    async details(item: Media, signal: AbortSignal): Promise<Media> {
        if (item.kind === 'episode') return item;
        const request = item.kind === 'series' ? ++this.seriesRequest : 0;
        const result = await this.loadDetails(item, signal);
        if (request) {
            const id = xtreamId(item.providerId) ?? item.providerId;
            if ((this.seriesProofs.get(id)?.request ?? 0) > request)
                return item;
            const proof = { request };
            this.seriesProofs.set(id, proof);
            this.detailProofs.set(result, proof);
        }
        const cached = rows([item.raw.details])[0];
        if (cached) this.verifiedFavoriteDetails.delete(cached);
        const saved = savedXtreamFavoriteHints(item);
        let confirmed = !saved;
        try {
            if (!validateXtreamFavoriteDetails(item, result)) {
                if (saved && item.kind === 'movie')
                    this.revokedMovieIds.add(
                        xtreamId(item.providerId) ?? item.providerId
                    );
                return item;
            }
            if (saved) {
                const proof = await verifyXtreamFavoriteCatalog(
                    item,
                    result,
                    signal,
                    this.client,
                    this.catalogs
                );
                if (!proof.matched) return item;
                confirmed = proof.confirmed;
            }
        } catch (failure) {
            if (
                saved &&
                failure instanceof FavoritesError &&
                failure.code === 'identity_conflict'
            ) {
                if (item.kind === 'movie')
                    this.revokedMovieIds.add(
                        xtreamId(item.providerId) ?? item.providerId
                    );
                return item;
            }
            throw failure;
        }
        if (saved && confirmed) this.verifiedFavoriteDetails.add(result);
        const info = (result.info ?? {}) as Record<string, unknown>;
        const seriesTitle =
            item.kind === 'series' && item.title !== `series ${item.providerId}`
                ? item.title
                : '';
        return {
            ...item,
            title: seriesTitle || text(info.name ?? info.title) || item.title,
            raw: { ...item.raw, details: result },
            description: text(info.plot ?? info.description),
            year: text(info.releasedate ?? info.releaseDate),
            poster: artwork(info.movie_image ?? info.cover) ?? item.poster,
            backdrop: artwork(
                Array.isArray(info.backdrop_path)
                    ? info.backdrop_path[0]
                    : info.backdrop_path
            ),
        };
    }
    private currentSeriesDetails(item: Media, details?: object) {
        if (!details) return false;
        const proof = this.detailProofs.get(details);
        return (
            !!proof &&
            this.verifiedFavoriteDetails.has(details) &&
            this.seriesProofs.get(
                xtreamId(item.providerId) ?? item.providerId
            ) === proof
        );
    }
    async episodes(item: Media, signal: AbortSignal): Promise<Media[]> {
        const original = rows([item.raw.details])[0];
        const saved = savedXtreamFavoriteHints(item);
        const detail =
            original && (!saved || this.currentSeriesDetails(item, original))
                ? item
                : await this.details(item, signal);
        const reply = rows([detail.raw.details])[0];
        if (!reply || (saved && !this.currentSeriesDetails(item, reply)))
            throw new Error('Favorite is unavailable from its provider.');
        const data = reply as {
            episodes?: Record<string, unknown>;
        };
        const result: Media[] = [];
        Object.keys(data.episodes ?? {}).forEach((season) =>
            rows(data.episodes?.[season]).forEach((r) => {
                const providerId = text(r.id);
                const number = Number(r.episode_num);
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
                            episode:
                                Number.isInteger(number) && number > 0
                                    ? number
                                    : undefined,
                            title: text(r.title) || `Episode ${r.episode_num}`,
                            raw: r,
                        },
                        detail
                    )
                );
            })
        );
        const proof = this.detailProofs.get(reply);
        if (proof)
            for (const episode of result)
                this.verifiedEpisodes.set(episode.raw, proof);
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
            if (item.raw.sharedFavoriteHints) {
                const streams = rows(
                    await this.client.request('get_live_streams', {}, signal)
                );
                this.catalogs.set('live', streams);
                const id = xtreamId(item.providerId);
                const matching = streams.filter(
                    (stream) =>
                        id !== undefined &&
                        xtreamId(stream.stream_id ?? stream.id) === id
                );
                if (!matching.length)
                    throw new Error(
                        'Favorite is unavailable from its provider.'
                    );
                checkXtreamFavoriteRows(item, matching);
            }
            return {
                url: this.client.stream(
                    'live',
                    item.providerId,
                    this.client.formats.includes('m3u8') ||
                        !this.client.formats.length
                        ? 'm3u8'
                        : this.client.formats[0]
                ),
            };
        }
        if (item.kind === 'episode') {
            item = await hydrateXtreamFavoriteEpisode(
                item,
                signal,
                (raw) => {
                    const parent = seriesForEpisode(item);
                    const proof = this.verifiedEpisodes.get(raw);
                    return (
                        !!parent &&
                        !!proof &&
                        this.seriesProofs.get(
                            xtreamId(parent.providerId) ?? parent.providerId
                        ) === proof
                    );
                },
                (parent, signal) => this.episodes(parent, signal)
            );
            return {
                item,
                url: this.client.stream(
                    'series',
                    item.providerId,
                    text(item.raw.container_extension)
                ),
            };
        }
        const saved = savedXtreamFavoriteHints(item);
        const cached = rows([item.raw.details])[0];
        if (!saved && cached && !validateXtreamFavoriteDetails(item, cached))
            throw new Error(
                'Movie stream identity does not match the selected title.'
            );
        let source = saved
            ? await savedXtreamMovieSource(
                  item,
                  signal,
                  this.client,
                  this.catalogs,
                  this.verifiedFavoriteDetails,
                  this.revokedMovieIds,
                  () => this.loadDetails(item, signal)
              )
            : (resolveXtreamVodPlaybackSource(
                  item.raw.details as XtreamVodDetails
              ) ??
              resolveXtreamVodPlaybackSource({
                  movie_data: item.raw,
              } as unknown as XtreamVodDetails));
        if (!source && !saved) {
            const detail = await this.details(item, signal);
            source = resolveXtreamVodPlaybackSource(
                detail.raw.details as XtreamVodDetails
            );
        }
        if (!source)
            throw new Error(
                'This movie has no complete stream ID and file extension or direct address.'
            );
        if (source.streamId !== Number(item.providerId))
            throw new Error(
                'Movie stream identity does not match the selected title.'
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
        this.catalogs.clear();
        this.seriesProofs.clear();
        this.sortedRows = undefined;
    }
}
