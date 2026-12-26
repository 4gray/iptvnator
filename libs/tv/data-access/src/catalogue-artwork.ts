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

/** Read only matching IDs from the verified stored account. No title queries or whole TV lists. */
export async function catalogueArtwork(
    library: ServerCatalogueLibrary,
    source: Source,
    items: Media[],
    signal: AbortSignal,
    publish: (posters: Map<string, string>, checked: Media[]) => void
) {
    if (
        source.provider !== 'xtream' ||
        source.searchBrowsing !== 'server' ||
        !source.libraryId
    )
        return;
    const etag = await verifyCatalogueSource(library, source, signal);
    for (const kind of ['movie', 'series', 'live'] as const) {
        const targets = items.filter(
            (item) =>
                item.sourceId === source.id &&
                item.kind === kind &&
                !item.poster &&
                item.providerId.length > 0 &&
                item.providerId.length <= 128
        );
        for (
            let i = 0;
            i < targets.length && !signal.aborted;
            i += XTREAM_CATALOGUE_PAGE_SIZE
        ) {
            const batch = targets.slice(i, i + XTREAM_CATALOGUE_PAGE_SIZE);
            const ids = [...new Set(batch.map((item) => item.providerId))];
            const result = await library.catalogue(
                source.libraryId,
                {
                    ids,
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
            if (
                !validPage(result, kind, 0) ||
                result.lookup !== true ||
                result.stale ||
                result.sourceEtag !== etag ||
                signal.aborted ||
                (await verifyAccount(library, source, signal)) !== etag ||
                signal.aborted
            )
                return;
            const found = collectPosters(result.items, batch, kind, source);
            if (!signal.aborted) publish(found, batch);
        }
    }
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
