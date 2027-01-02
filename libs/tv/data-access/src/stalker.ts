import { hydrateStalkerFavorite } from './favorites-stalker';
import {
    resolveStalkerStaticPlaybackUrl,
    resolveStalkerPlaybackUrl,
    shouldResolveMovieFileId,
    StalkerPagedCatalog,
    resolveStalkerArtwork,
} from '@iptvnator/portal/stalker/client';
import {
    isStalkerSeriesItem,
    isStalkerStreamCredentialSafe,
} from '@iptvnator/shared/interfaces';
import {
    Catalog,
    type CategoryProjection,
    tvCatalogPageSize,
    CatalogSort,
    Kind,
    Media,
    type Program,
    Source,
    ProviderClient,
    rows,
    text,
    identity,
} from '@iptvnator/tv/util';
import { StalkerSession } from './stalker-session';
import { StalkerEpgBulk } from './stalker-epg-bulk';
import {
    stalkerEpisodeCommand,
    stalkerEpisodes,
    unwrap,
} from './stalker-series';
import { ProviderUnavailableError, type ProviderGateway } from './gateway';
import { StalkerSelectedCatalogue } from './stalker-selected-catalogue';

/** How long one guide row waits for the shared bulk guide before asking per channel. */
const BULK_WAIT_MS = 3000;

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
    private selectedPages: StalkerSelectedCatalogue;
    private bulk: StalkerEpgBulk;
    constructor(
        private source: Source,
        transport: ProviderGateway,
        save: (s: Source) => Promise<void>
    ) {
        this.session = new StalkerSession(source, transport, save);
        this.bulk = new StalkerEpgBulk(this.session);
        this.selectedPages = new StalkerSelectedCatalogue(
            (params, signal) => this.session.request(params, signal),
            (kind, signal) => this.categoryRows(kind, signal, true),
            (row, kind, name) => this.media(row, kind, name),
            tvCatalogPageSize()
        );
        this.pages = new StalkerPagedCatalog(
            (params, signal) => this.session.request(params, signal),
            tvCatalogPageSize()
        );
    }
    connect(signal: AbortSignal) {
        return this.session.discover(signal);
    }
    private media(
        raw: Record<string, unknown>,
        kind: Kind,
        categoryName?: string
    ): Media {
        const id = [raw.id, raw.stream_id, raw.movie_id].find(
            (v) => v != null && String(v).trim()
        );
        const actualKind =
            kind === 'movie' && isStalkerSeriesItem(raw) ? 'series' : kind;
        return {
            id: identity(this.source, actualKind, `${kind}:${id}`),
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
            category: text(raw.category_id),
            categoryName,
            raw: {
                ...raw,
                origin:
                    kind === 'movie'
                        ? 'vod'
                        : kind === 'live'
                          ? 'itv'
                          : 'series',
            },
        };
    }
    revision(kind: Kind) {
        return this.selectedPages.revision(kind);
    }
    private async categoryRows(
        kind: Kind,
        signal: AbortSignal,
        strict = false
    ) {
        const type =
            kind === 'movie' ? 'vod' : kind === 'live' ? 'itv' : 'series';
        const response = await this.session.request(
            {
                type,
                action: kind === 'live' ? 'get_genres' : 'get_categories',
            },
            signal
        );
        if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
        const result = unwrap(response);
        const total = (response as { js?: { total_items?: unknown } })?.js
            ?.total_items;
        if (
            strict &&
            (!Array.isArray(result) ||
                (total !== undefined &&
                    total !== result.length &&
                    total !== String(result.length)) ||
                !result.every((row) => {
                    if (!row || typeof row !== 'object' || Array.isArray(row))
                        return false;
                    const id = row.category_id ?? row.id;
                    return typeof id === 'string'
                        ? !!id.trim()
                        : Number.isSafeInteger(id);
                }))
        )
            throw new ProviderUnavailableError(
                'This Stalker portal did not return a reliable category inventory.',
                false
            );
        return rows(result).map((c) => ({
            id: text(c.category_id ?? c.id),
            name: text(c.category_name ?? c.title ?? c.name),
        }));
    }
    async catalogCategories(kind: Kind, signal: AbortSignal) {
        return this.categoryRows(kind, signal, true);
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
        const type =
            kind === 'movie' ? 'vod' : kind === 'live' ? 'itv' : 'series';
        if (selection?.restricted)
            return this.selectedPages.page(
                { kind, category, query, sort, selection },
                page,
                signal
            );
        const categories = await this.categoryRows(kind, signal);
        const response = await this.pages.load(
            {
                type,
                category: category || '*',
                genre: kind === 'movie' ? '0' : category || '*',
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
            items: response.data.map((r) =>
                this.media(r, kind, categoryNames.get(text(r.category_id)))
            ),
            page,
            pageSize: response.pageSize,
            total: response.total,
            categories,
        };
    }
    async details(
        item: Media,
        signal: AbortSignal = new AbortController().signal
    ) {
        item = await hydrateStalkerFavorite(
            item,
            (params, abort) => this.session.request(params, abort),
            signal
        );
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
    episodes(item: Media, signal: AbortSignal) {
        return stalkerEpisodes(this.session, this.source, item, signal);
    }
    async epg(item: Media, signal: AbortSignal) {
        const { first, late } = await this.bulk.getWithin(signal, BULK_WAIT_MS);
        if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
        const available = () =>
            normalizePrograms(
                rows((first ?? this.bulk.peek())?.[item.providerId])
            );
        const primary = available();
        if (coversNow(primary)) return primary;

        const request = new AbortController();
        const cancel = () => request.abort();
        signal.addEventListener('abort', cancel, { once: true });
        try {
            const short = this.session
                .request(
                    {
                        type: 'itv',
                        action: 'get_short_epg',
                        ch_id: item.providerId,
                        size: 12,
                    },
                    request.signal
                )
                .then((response) => normalizePrograms(rows(unwrap(response))));
            // A late bulk guide can replace a pending short request only
            // when it covers the current programme for this channel.
            const current = late?.then(() =>
                !request.signal.aborted && coversNow(available()) ? [] : short
            );
            const programs = await (current
                ? Promise.race([short, current])
                : short);
            // An empty row is cached for five minutes. Give the shared
            // request the rest of the caller's deadline before returning it.
            if (!programs.length && late) await late;
            if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
            // Keep the longer bulk schedule; it owns exact start-time collisions.
            const merged = new Map(
                [...programs, ...available()].map((p) => [p.start, p])
            );
            return [...merged.values()].sort((a, b) => a.start - b.start);
        } catch (error) {
            if (signal.aborted || (error as Error)?.name === 'AbortError')
                throw error;
            if (late) await late;
            if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
            const bulkPrograms = available();
            if (!bulkPrograms.length) throw error;
            return bulkPrograms;
        } finally {
            signal.removeEventListener('abort', cancel);
            cancel();
        }
    }

    async resolve(item: Media, signal: AbortSignal) {
        item = await hydrateStalkerFavorite(
            item,
            (params, abort) => this.session.request(params, abort),
            signal
        );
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
        let url =
            item.kind !== 'episode'
                ? resolveStalkerStaticPlaybackUrl(item.raw, cmd)
                : undefined;
        if (!url) {
            const result = (await this.session.request(
                {
                    type:
                        item.kind === 'live'
                            ? item.raw.favoriteContentType === 'radio'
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
                signal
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
        this.selectedPages.clear();
    }
}

function coversNow(programs: Program[]) {
    const now = Date.now();
    return programs.some((p) => p.start <= now && p.end > now);
}

/** TV view-model timestamps; normalize before deciding whether bulk answers now. */
function normalizePrograms(data: Record<string, unknown>[]) {
    return data
        .map((p) => ({
            title: text(p.name ?? p.title),
            description: text(p.descr),
            start:
                Number(p.start_timestamp) * 1000 ||
                Date.parse(text(p.time).replace(' ', 'T')),
            end:
                Number(p.stop_timestamp) * 1000 ||
                Date.parse(text(p.time_to).replace(' ', 'T')),
        }))
        .filter(
            (p) =>
                Number.isFinite(p.start) &&
                Number.isFinite(p.end) &&
                p.end > p.start
        );
}
