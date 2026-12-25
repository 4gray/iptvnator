import { artwork, text, type Media, type Source } from '@iptvnator/tv/util';
import {
    XTREAM_CATALOGUE_PAGE_SIZE,
    type XtreamCataloguePage,
} from '@iptvnator/shared/interfaces';
import { ServerCatalogueLibrary } from './server-catalogue-library';
import {
    validPage,
    verifyAccount,
    verifyCatalogueSource,
} from './server-catalog-provider';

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
    retrySoon?: boolean,
    description?: { item: Media; text: string }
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
    rejected: (item: Media) => string | undefined;
};

/** Read only matching IDs from the verified stored account. No title queries or whole TV lists. */
export async function catalogueArtwork(
    library: ServerCatalogueLibrary,
    source: Source,
    items: Media[],
    signal: AbortSignal,
    publish: PublishArtwork,
    allowExact = true,
    attempted = new Set<string>(),
    rejected: (item: Media) => string | undefined = () => undefined
) {
    if (
        source.provider !== 'xtream' ||
        source.searchBrowsing !== 'server' ||
        !source.libraryId
    )
        return;
    const etag = await verifyCatalogueSource(library, source, signal);
    const warmOnly = await library.supportsWarmArtwork(signal);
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
        rejected,
    };
    const kinds = [...new Set(items.map((item) => item.kind))].filter(
        (kind): kind is ArtworkKind => kind !== 'episode'
    );
    for (const kind of kinds) {
        const targets = items.filter((item) =>
            artworkTarget(item, source, kind)
        );
        for (
            let i = 0;
            i < targets.length && !signal.aborted;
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
        !read.signal.aborted &&
        (await verifyAccount(read.library, read.source, read.signal)) ===
            read.etag &&
        !read.signal.aborted
    );
}

async function fetchBatch(
    read: ArtworkRead,
    kind: ArtworkKind,
    batch: Media[]
) {
    const { library, source, signal, etag, warmOnly, publish } = read;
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
    for (const item of batch) {
        const poster = found.get(item.id);
        if (poster && read.rejected(item) === poster) found.delete(item.id);
    }
    if (!signal.aborted) publish(found, batch);
    // Some warm provider lists contain the exact title but no usable cover.
    // A bounded exact detail lookup can recover it without another full list.
    const missing = batch.filter(
        (item) => !found.has(item.id) && (warmOnly || !!read.rejected(item))
    );
    if (missing.length && !(await recoverMissing(read, kind, missing)))
        return false;
    return true;
}

function exactCandidate(read: ArtworkRead, item: Media) {
    return (
        !read.attempted.has(item.id) &&
        /^\d{1,15}$/.test(item.providerId) &&
        Number(item.providerId) > 0
    );
}

async function recoverMissing(
    read: ArtworkRead,
    kind: ArtworkKind,
    items: Media[]
) {
    const available =
        kind !== 'live' &&
        read.allowExact &&
        items.some((item) => exactCandidate(read, item)) &&
        (await read.library.supportsProviderMetadata(read.signal));
    if (available && read.budget && !(await exactBatch(read, items)))
        return false;
    // Cold/unknown remains retryable; do not infer permanent absence.
    if (!read.signal.aborted)
        read.publish(
            new Map(),
            items,
            available && items.some((item) => exactCandidate(read, item))
        );
    return true;
}

async function coldBatch(read: ArtworkRead, kind: ArtworkKind, batch: Media[]) {
    return (await current(read)) && recoverMissing(read, kind, batch);
}

async function exactBatch(read: ArtworkRead, batch: Media[]) {
    const selected = batch
        .filter((item) => exactCandidate(read, item))
        .slice(0, read.budget);
    read.budget -= selected.length;
    selected.forEach((item) => read.attempted.add(item.id));
    // At most the existing four-request total budget. A slow or missing
    // first poster must not hold up its siblings.
    const verified = await Promise.all(
        selected.map(async (item) => {
            const exact = await exactPoster(
                read.library,
                read.source,
                item,
                read.etag,
                read.signal
            );
            if (!(await current(read))) return false;
            const poster = exact?.poster;
            read.publish(
                poster && read.rejected(item) !== poster
                    ? new Map([[item.id, poster]])
                    : new Map(),
                [item],
                undefined,
                exact?.description
                    ? { item, text: exact.description }
                    : undefined
            );
            return true;
        })
    );
    return verified.every(Boolean);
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

async function exactPoster(
    library: ServerCatalogueLibrary,
    source: Source,
    item: Media,
    etag: string,
    signal: AbortSignal
) {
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
            info?: {
                cover?: unknown;
                movie_image?: unknown;
                plot?: unknown;
                description?: unknown;
            };
        };
        if (!abort.signal.aborted)
            return {
                poster: safeCataloguePoster(
                    payload?.info?.movie_image ?? payload?.info?.cover,
                    source
                ),
                description:
                    item.kind === 'movie'
                        ? (
                              text(payload?.info?.plot) ||
                              text(payload?.info?.description)
                          )
                              .trim()
                              .slice(0, 2048)
                        : undefined,
            };
    } catch {
        // Unknown art stays a placeholder until another authorized warm lookup.
    } finally {
        clearTimeout(timer);
        signal.removeEventListener('abort', cancel);
    }
    return undefined;
}
