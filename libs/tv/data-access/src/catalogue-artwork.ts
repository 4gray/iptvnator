import { artwork, text, type Media, type Source } from '@iptvnator/tv/util';
import {
    XTREAM_CATALOGUE_PAGE_SIZE,
    type XtreamCataloguePage,
} from '@iptvnator/shared/interfaces';
import { ServerCatalogueLibrary } from './server-catalogue-library';
import { validPage, verifyCatalogueSource } from './server-catalog-provider';

const CATALOGUE_ARTWORK_KILL_SWITCH = 'iptvnator.tv.disableCatalogueArtwork';

export function catalogueArtworkEnabled(): boolean {
    try {
        return (
            typeof window === 'undefined' ||
            window.localStorage.getItem(CATALOGUE_ARTWORK_KILL_SWITCH) !== '1'
        );
    } catch {
        return true;
    }
}

export function safeCataloguePoster(value: unknown, source: Source) {
    const poster = artwork(value);
    if (!poster) return undefined;
    try {
        const url = new URL(poster);
        const credentials = [source.username, source.password].filter(Boolean);
        let unsafe = false;
        url.searchParams.forEach((v, k) => {
            if (
                /^(username|password|token|access_token|auth|authorization|api_key|apikey|key|secret)$/i.test(
                    k
                ) ||
                credentials.includes(v)
            )
                unsafe = true;
        });
        return unsafe ||
            url.pathname
                .split('/')
                .some((part) => credentials.includes(decodeURIComponent(part)))
            ? undefined
            : poster;
    } catch {
        return undefined;
    }
}

type ArtworkKind = 'movie' | 'series' | 'live';
type PublishArtwork = (
    posters: Map<string, string>,
    checked: Media[],
    retrySoon?: boolean
) => void;
type ArtworkRead = {
    library: ServerCatalogueLibrary;
    source: Source;
    signal: AbortSignal;
    etag: string;
    warmOnly: boolean;
    allowExact: boolean;
    budget: number;
    attempted: Set<string>;
    publish: PublishArtwork;
};

/** Read only matching IDs from the verified stored account. No title queries or whole TV lists. */
export async function catalogueArtwork(
    library: ServerCatalogueLibrary,
    source: Source,
    items: Media[],
    signal: AbortSignal,
    publish: PublishArtwork,
    allowExact = true,
    attempted = new Set<string>()
) {
    if (
        !catalogueArtworkEnabled() ||
        signal.aborted ||
        source.provider !== 'xtream' ||
        source.searchBrowsing !== 'server' ||
        !source.libraryId
    )
        return;
    const etag = await verifyCatalogueSource(library, source, signal);
    if (!catalogueArtworkEnabled() || signal.aborted) return;
    const warmOnly = await library.supportsWarmArtwork(signal);
    if (!catalogueArtworkEnabled() || signal.aborted) return;
    const read: ArtworkRead = {
        library,
        source,
        signal,
        etag,
        warmOnly,
        allowExact,
        budget: allowExact ? 4 : 0,
        attempted,
        publish,
    };
    for (const kind of ['movie', 'series', 'live'] as const) {
        const targets = items.filter((item) =>
            artworkTarget(item, source, kind)
        );
        for (
            let i = 0;
            i < targets.length && !signal.aborted && catalogueArtworkEnabled();
            i += XTREAM_CATALOGUE_PAGE_SIZE
        )
            if (
                !(await fetchBatch(
                    read,
                    kind,
                    targets.slice(i, i + XTREAM_CATALOGUE_PAGE_SIZE)
                ))
            )
                return;
    }
}

function artworkTarget(item: Media, source: Source, kind: ArtworkKind) {
    return (
        item.sourceId === source.id &&
        item.kind === kind &&
        !item.poster &&
        item.providerId.length > 0 &&
        item.providerId.length <= 128
    );
}

async function current(read: ArtworkRead) {
    return (
        catalogueArtworkEnabled() &&
        !read.signal.aborted &&
        (await verifyCatalogueSource(
            read.library,
            read.source,
            read.signal
        )) === read.etag &&
        !read.signal.aborted &&
        catalogueArtworkEnabled()
    );
}

async function fetchBatch(
    read: ArtworkRead,
    kind: ArtworkKind,
    batch: Media[]
) {
    const { library, source, signal, etag, warmOnly, publish } = read;
    if (!catalogueArtworkEnabled() || signal.aborted) return false;
    const ids = [...new Set(batch.map((item) => item.providerId))];
    const result = await library.catalogue(
        source.libraryId!,
        {
            ids,
            ...(warmOnly ? { cacheOnly: true as const } : {}),
            kind,
            page: 0,
            limit: XTREAM_CATALOGUE_PAGE_SIZE,
            sort: 'provider',
            q: '',
            category: '',
            refresh: false,
        },
        etag,
        signal
    );
    if (!catalogueArtworkEnabled() || signal.aborted) return false;
    if (warmOnly && isUncached(result, etag))
        return coldBatch(read, kind, batch);
    if (
        !validPage(result, kind, 0) ||
        result.lookup !== true ||
        result.stale ||
        result.sourceEtag !== etag ||
        !(await current(read))
    )
        return false;
    const found = collectPosters(result.items, batch, kind, source);
    if (!signal.aborted && catalogueArtworkEnabled()) publish(found, batch);
    return true;
}

function exactCandidate(read: ArtworkRead, item: Media) {
    return (
        !read.attempted.has(item.id) &&
        /^\d{1,15}$/.test(item.providerId) &&
        Number(item.providerId) > 0
    );
}

async function coldBatch(read: ArtworkRead, kind: ArtworkKind, batch: Media[]) {
    if (!(await current(read))) return false;
    const exactAvailable =
        kind !== 'live' &&
        read.allowExact &&
        batch.some((item) => exactCandidate(read, item)) &&
        (await read.library.catalogueAuthority(read.signal)).metadata;
    if (read.budget && exactAvailable && !(await exactBatch(read, batch)))
        return false;
    // Cold/unknown remains retryable; no item absence is inferred.
    if (!read.signal.aborted && catalogueArtworkEnabled())
        read.publish(
            new Map(),
            batch,
            exactAvailable && batch.some((item) => exactCandidate(read, item))
        );
    return true;
}

async function exactBatch(read: ArtworkRead, batch: Media[]) {
    for (const item of batch) {
        if (!read.budget || read.signal.aborted || !catalogueArtworkEnabled())
            break;
        if (!exactCandidate(read, item)) continue;
        read.budget--;
        read.attempted.add(item.id);
        const poster = await exactPoster(read, item);
        if (!(await current(read))) return false;
        read.publish(poster ? new Map([[item.id, poster]]) : new Map(), [item]);
    }
    return true;
}

function collectPosters(
    rows: XtreamCataloguePage['items'],
    batch: Media[],
    kind: 'movie' | 'series' | 'live',
    source: Source
) {
    const found = new Map<string, string>();
    for (const item of batch) {
        const row = rows.find(
            (row) =>
                text(
                    kind === 'series'
                        ? row.series_id
                        : (row.stream_id ?? row.id)
                ) === item.providerId
        );
        const poster = safeCataloguePoster(
            row?.stream_icon ?? row?.cover,
            source
        );
        if (poster) found.set(item.id, poster);
    }
    return found;
}

function isUncached(value: unknown, etag: string): boolean {
    const page = value as XtreamCataloguePage;
    return (
        !!page &&
        page.uncached === true &&
        page.lookup === true &&
        page.sourceEtag === etag &&
        page.revision === 0 &&
        Array.isArray(page.items) &&
        page.items.length === 0 &&
        page.total === 0 &&
        !page.stale
    );
}

async function exactPoster(read: ArtworkRead, item: Media) {
    const { library, source, etag, signal } = read;
    const abort = new AbortController();
    const cancel = () => abort.abort();
    signal.addEventListener('abort', cancel);
    const timer = setTimeout(cancel, 5000);
    try {
        if (signal.aborted) return undefined;
        const payload = (await library.providerMetadata(
            source.libraryId!,
            item.kind === 'series' ? 'get_series_info' : 'get_vod_info',
            item.providerId,
            etag,
            abort.signal
        )) as {
            stream_id?: unknown;
            movie_data?: { stream_id?: unknown };
            series_id?: unknown;
            info?: {
                series_id?: unknown;
                cover?: unknown;
                movie_image?: unknown;
            };
        };
        // Older providers omit the ID. Never reuse a cover for a different title.
        const ids =
            item.kind === 'series'
                ? [payload?.series_id, payload?.info?.series_id]
                : [payload?.stream_id, payload?.movie_data?.stream_id];
        if (
            ids.some(
                (id) => id != null && id !== '' && text(id) !== item.providerId
            )
        )
            return undefined;
        if (!abort.signal.aborted)
            return safeCataloguePoster(
                payload?.info?.movie_image ?? payload?.info?.cover,
                source
            );
    } catch {
        // Unknown art stays a placeholder until another authorized warm lookup.
    } finally {
        clearTimeout(timer);
        signal.removeEventListener('abort', cancel);
    }
    return undefined;
}
