import {
    resolveStalkerPlaybackUrl,
    shouldResolveMovieFileId,
    StalkerPagedCatalog,
    resolveStalkerArtwork,
} from '@iptvnator/portal/stalker/client';
import {
    isStalkerSeriesItem,
    isStalkerRadioItem,
    isStalkerStreamCredentialSafe,
} from '@iptvnator/shared/interfaces';
import {
    Catalog,
    CatalogSort,
    Kind,
    Media,
    Source,
    ProviderClient,
    rows,
    text,
    identity,
    seriesForEpisode,
} from '@iptvnator/tv/util';
import { StalkerSession } from './stalker-session';
import { normalizePrograms, StalkerEpgBulk } from './stalker-epg-bulk';
import {
    stalkerEpisodeCommand,
    stalkerEpisodes,
    unwrap,
} from './stalker-series';
import {
    hydrateSharedStalker,
    stalkerStaticPlaybackUrl,
} from './stalker-favorite-media';
import { stalkerMediaReference } from './favorites-refs';
import { ProviderTransport } from './transport';
export class StalkerProvider implements ProviderClient {
    readonly capabilities = {
        live: true,
        movies: true,
        series: true,
        vodSeries: true,
        epg: true,
    };
    private session: StalkerSession;
    private pages: StalkerPagedCatalog;
    private bulk: StalkerEpgBulk;
    private verifiedFavorites = new WeakMap<object, number>();
    private verifiedChannelIds = new WeakMap<
        object,
        { id: string; generation: number }
    >();
    constructor(
        private source: Source,
        transport: ProviderTransport,
        save: (s: Source) => Promise<void>
    ) {
        this.session = new StalkerSession(source, transport, save);
        this.bulk = new StalkerEpgBulk(this.session);
        this.pages = new StalkerPagedCatalog((params, signal) =>
            this.session.request(params, signal)
        );
    }
    connect(signal: AbortSignal) {
        return this.session.discover(signal);
    }
    private media(raw: Record<string, unknown>, kind: Kind): Media {
        const id = [raw.id, raw.stream_id, raw.series_id, raw.movie_id].find(
            (v) => v != null && String(v).trim()
        );
        const actualKind =
            kind === 'movie' && isStalkerSeriesItem(raw) ? 'series' : kind;
        const radio = kind === 'live' && isStalkerRadioItem(raw);
        return {
            id: identity(
                this.source,
                actualKind,
                `${radio ? 'radio' : kind}:${id}`
            ),
            sourceId: this.source.id,
            providerId: text(id),
            kind: actualKind,
            title:
                [raw.o_name, raw.name, raw.title]
                    .map(text)
                    .find((value) => value.trim()) ?? '',
            poster: resolveStalkerArtwork(
                this.source.endpoint ?? this.source.url,
                raw.cover,
                raw.screenshot_uri,
                raw.logo,
                raw.poster_url
            ),
            description: text(raw.description),
            year: text(raw.year),
            category:
                (kind === 'live' ? text(raw.tv_genre_id).trim() : '') ||
                text(raw.category_id),
            raw: {
                ...raw,
                ...(radio ? { radio: 'true' } : {}),
                origin:
                    kind === 'movie'
                        ? 'vod'
                        : kind === 'live'
                          ? 'itv'
                          : 'series',
            },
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
        const type =
            kind === 'movie' ? 'vod' : kind === 'live' ? 'itv' : 'series';
        const categories = rows(
            unwrap(
                await this.session.request(
                    {
                        type,
                        action:
                            kind === 'live' ? 'get_genres' : 'get_categories',
                    },
                    signal
                )
            )
        ).map((c) => ({ id: text(c.id), name: text(c.title ?? c.name) }));
        const response = await this.pages.load(
            {
                type,
                category: category || '*',
                genre: category || '*',
                search: query,
                ...(kind !== 'live' && sort !== 'provider'
                    ? { sortby: sort === 'recent' ? 'added' : 'name' }
                    : {}),
            },
            page,
            signal
        );
        const categoryNames = new Map(categories.map((c) => [c.id, c.name]));
        return {
            items: response.data.map((row) => {
                const item = this.media(row, kind);
                return {
                    ...item,
                    categoryName: categoryNames.get(item.category ?? ''),
                };
            }),
            page,
            pageSize: response.pageSize,
            total: response.total,
            categories,
        };
    }
    private async hydrateShared(
        item: Media,
        signal: AbortSignal,
        retry = true
    ): Promise<Media> {
        if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
        if (this.verifiedFavorites.get(item.raw) === this.session.generation)
            return item;
        const parent = seriesForEpisode(item);
        if (parent?.raw.sharedReference) {
            const episodes = await this.episodes(parent, signal);
            const matches = episodes.filter(
                (candidate) =>
                    (!item.raw.lazyEpisode ||
                        candidate.providerId === item.providerId) &&
                    candidate.season === item.season &&
                    candidate.episode === item.episode
            );
            if (matches.length !== 1)
                throw new Error(
                    'Saved episode is no longer supplied by this series.'
                );
            return { ...matches[0], id: item.id };
        }
        this.verifiedChannelIds.delete(item.raw);
        const generation = this.session.generation;
        const hydrated = await hydrateSharedStalker(
            item,
            signal,
            this.session,
            (raw, kind) => this.media(raw, kind)
        );
        if (generation !== this.session.generation) {
            if (retry) return this.hydrateShared(item, signal, false);
            throw new Error('Stalker session changed during favorite lookup.');
        }
        if (hydrated !== item && !signal.aborted) {
            this.verifiedFavorites.set(hydrated.raw, this.session.generation);
            if (hydrated.kind === 'live')
                this.verifiedChannelIds.set(item.raw, {
                    id: hydrated.providerId,
                    generation: this.session.generation,
                });
        }
        return hydrated;
    }

    async details(item: Media, signal = new AbortController().signal) {
        if (item.kind === 'movie' || item.kind === 'series')
            item = await this.hydrateShared(item, signal);
        return {
            ...item,
            poster:
                item.poster ??
                resolveStalkerArtwork(
                    this.source.endpoint ?? this.source.url,
                    item.raw.cover,
                    item.raw.screenshot_uri,
                    item.raw.logo,
                    item.raw.poster_url
                ),
        };
    }
    async episodes(
        item: Media,
        signal: AbortSignal,
        retry = true
    ): Promise<Media[]> {
        const parent = await this.hydrateShared(item, signal);
        const generation = this.session.generation;
        const episodes = await stalkerEpisodes(
            this.session,
            this.source,
            parent,
            signal
        );
        if (
            parent.raw.sharedReference &&
            generation !== this.session.generation
        ) {
            if (retry) return this.episodes(item, signal, false);
            throw new Error('Stalker session changed during episode lookup.');
        }
        if (parent.raw.sharedReference)
            for (const episode of episodes)
                this.verifiedFavorites.set(episode.raw, generation);
        return episodes;
    }
    async epg(item: Media, signal: AbortSignal) {
        if (stalkerMediaReference(item)?.kind === 'radio') return [];
        const verified = this.verifiedChannelIds.get(item.raw);
        const channelId =
            verified?.generation === this.session.generation
                ? verified.id
                : (await this.hydrateShared(item, signal)).providerId;
        let bulk: Record<string, unknown> = {};
        try {
            bulk = await this.bulk.get(signal);
        } catch (error) {
            if (signal.aborted || (error as Error)?.name === 'AbortError')
                throw new DOMException('Aborted', 'AbortError');
        }
        if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
        const primary = normalizePrograms(rows(bulk[channelId]));
        const now = Date.now();
        if (primary.some((p) => p.start <= now && p.end > now)) return primary;
        try {
            const short = normalizePrograms(
                rows(
                    unwrap(
                        await this.session.request(
                            {
                                type: 'itv',
                                action: 'get_short_epg',
                                ch_id: channelId,
                                size: 12,
                            },
                            signal
                        )
                    )
                )
            );
            if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
            // Keep the longer bulk schedule; it owns exact start-time collisions.
            const merged = new Map(
                [...short, ...primary].map((p) => [p.start, p])
            );
            return [...merged.values()].sort((a, b) => a.start - b.start);
        } catch (error) {
            if (
                signal.aborted ||
                (error as Error)?.name === 'AbortError' ||
                !primary.length
            )
                throw error;
            return primary;
        }
    }

    async resolve(
        item: Media,
        signal: AbortSignal,
        retry = true
    ): Promise<import('@iptvnator/tv/util').Playback> {
        const original = item;
        const shared = !!(
            item.raw.sharedReference ||
            seriesForEpisode(item)?.raw.sharedReference
        );
        const started = this.session.generation;
        item = await this.hydrateShared(item, signal);
        retry &&= started === this.session.generation;
        const restart = () => {
            if (!retry)
                throw new Error(
                    'Stalker rejected the repaired playback session.'
                );
            return this.resolve(original, signal, false);
        };
        const generation = this.session.generation;
        let cmd =
            item.kind === 'episode'
                ? await stalkerEpisodeCommand(
                      this.session,
                      this.source,
                      item,
                      signal
                  )
                : text(item.raw.cmd);
        if (!cmd) throw new Error('Provider supplied no playback command.');
        if (shouldResolveMovieFileId(item.raw, cmd)) {
            const files = rows(
                unwrap(
                    await this.session.request(
                        {
                            type: 'vod',
                            action: 'get_ordered_list',
                            movie_id: item.providerId,
                            p: 1,
                        },
                        signal
                    )
                )
            );
            if (!files[0]?.id) throw new Error('Movie has no playable file.');
            cmd = `/media/file_${files[0].id}.mpg`;
        }
        if (shared && generation !== this.session.generation) return restart();
        let url =
            item.kind !== 'episode'
                ? stalkerStaticPlaybackUrl(item, cmd)
                : undefined;
        if (!url) {
            const result = (await this.session.request(
                {
                    type:
                        item.kind === 'live'
                            ? stalkerMediaReference(item)?.kind === 'radio'
                                ? 'radio'
                                : 'itv'
                            : item.raw.origin === 'series'
                              ? 'series'
                              : 'vod',
                    action: 'create_link',
                    cmd,
                    disable_ad: '0',
                    download: '0',
                    ...(item.raw.series && item.kind === 'episode'
                        ? { type: 'vod', series: Number(item.raw.series) }
                        : {}),
                },
                signal,
                shared
                    ? async () => ({
                          js: {
                              cmd: (await restart()).url,
                          },
                      })
                    : undefined,
                !shared || retry
            )) as { js?: { cmd?: string } };
            url = resolveStalkerPlaybackUrl(
                this.source.endpoint ?? this.source.url,
                cmd,
                result?.js?.cmd ?? ''
            );
        }
        if (!url || !/^https?:\/\//i.test(url))
            throw new Error('No playable HTTP stream was returned.');
        return {
            url,
            requiresHeaders: isStalkerStreamCredentialSafe(
                this.source.endpoint ?? this.source.url,
                url
            ),
        };
    }
    dispose() {
        this.bulk.dispose();
        this.session.dispose();
        this.pages.clear();
    }
}
