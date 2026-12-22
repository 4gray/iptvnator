import {
    XTREAM_CATALOGUE_PAGE_SIZE,
    type XtreamCataloguePage,
} from '@iptvnator/shared/interfaces';
import type {
    Catalog,
    CatalogSort,
    Kind,
    Media,
    ProviderClient,
    Source,
} from '@iptvnator/tv/util';
import { text } from '@iptvnator/tv/util';
import { ProviderUnavailableError } from './gateway';
import { ServerCatalogueLibrary } from './server-catalogue-library';
import { sameLibrarySource } from './library-sources';
import type { XtreamProvider } from './xtream';

const unavailable = () =>
    new ProviderUnavailableError(
        'Server browsing is unavailable. Reconnect the library or choose Use this TV in Settings.',
        false
    );

/** Verify the capability and exact stored provider account before querying any index. */
export async function verifyCatalogueSource(
    library: ServerCatalogueLibrary,
    source: Source,
    signal: AbortSignal
) {
    if (
        source.provider !== 'xtream' ||
        !source.libraryId ||
        !(await library.supportsCatalogue(signal))
    )
        throw unavailable();
    return verifyAccount(library, source, signal);
}

export async function verifyAccount(
    library: ServerCatalogueLibrary,
    source: Source,
    signal: AbortSignal
) {
    const { source: remote, etag } = await library.catalogueSource(
        source.libraryId!,
        signal
    );
    if (
        signal.aborted ||
        remote.libraryId !== source.libraryId ||
        !sameLibrarySource(source, remote) ||
        source.password !== remote.password ||
        source.userAgent !== remote.userAgent ||
        source.referrer !== remote.referrer ||
        source.origin !== remote.origin
    )
        throw unavailable();
    return etag;
}

export function validPage(
    value: unknown,
    kind: Exclude<Kind, 'episode'>,
    page: number
): value is XtreamCataloguePage {
    const result = value as XtreamCataloguePage;
    const fields = new Set([
        'stream_id',
        'id',
        'series_id',
        'container_extension',
        'name',
        'title',
        'o_name',
        'original_name',
        'added',
        'last_modified',
        'category_id',
        'year',
        'releaseDate',
        'releasedate',
        'tmdb_id',
        'genre',
        'genres_str',
        'country',
        'stream_icon',
        'cover',
        'backdrop_path',
    ]);
    return (
        !!result &&
        Array.isArray(result.items) &&
        result.items.length <= XTREAM_CATALOGUE_PAGE_SIZE &&
        Number.isSafeInteger(result.total) &&
        result.total >= 0 &&
        result.page === page &&
        result.limit === XTREAM_CATALOGUE_PAGE_SIZE &&
        Number.isSafeInteger(result.revision) &&
        result.revision > 0 &&
        Array.isArray(result.categories) &&
        result.categories.length <= 10000 &&
        result.categories.every(
            (row) =>
                row &&
                typeof row.id === 'string' &&
                typeof row.name === 'string'
        ) &&
        result.items.every(
            (row) =>
                row &&
                typeof row === 'object' &&
                !Array.isArray(row) &&
                !!text(
                    kind === 'series'
                        ? row.series_id
                        : (row.stream_id ?? row.id)
                ) &&
                !!text(row.name ?? row.title) &&
                Object.entries(row).every(
                    ([key, value]) =>
                        fields.has(key) &&
                        ((typeof value === 'number' &&
                            Number.isFinite(value)) ||
                            (typeof value === 'string' && value.length <= 2048))
                )
        )
    );
}

/** Bounded server pages only. Details, playback and EPG stay on the original provider. */
export class ServerCatalogProvider implements ProviderClient {
    readonly capabilities;
    readonly serverBrowsing = true as const;
    private revisions = new Map<
        Kind,
        { sourceEtag: string; serverRevision: number; localRevision: number }
    >();
    constructor(
        private source: Source,
        private local: XtreamProvider,
        private library?: ServerCatalogueLibrary
    ) {
        this.capabilities = local.capabilities;
    }
    revision(kind: Kind) {
        return this.revisions.get(kind)?.localRevision ?? 0;
    }
    async connect(signal: AbortSignal) {
        if (!this.library) throw unavailable();
        await verifyCatalogueSource(this.library, this.source, signal);
        return this.local.connect(signal);
    }
    async catalog(
        kind: Kind,
        category: string,
        page: number,
        query: string,
        signal: AbortSignal,
        sort: CatalogSort = 'recent'
    ): Promise<Catalog> {
        if (kind === 'episode')
            throw new Error('Episodes are opened from a series.');
        if (query.length > 200)
            throw new ProviderUnavailableError(
                'Search must be 200 characters or fewer.',
                false
            );
        try {
            if (!this.library) throw unavailable();
            const etag = await verifyCatalogueSource(
                this.library,
                this.source,
                signal
            );
            const result = await this.library.catalogue(
                this.source.libraryId!,
                {
                    kind,
                    category,
                    page,
                    q: query,
                    sort,
                    limit: XTREAM_CATALOGUE_PAGE_SIZE,
                    refresh: false,
                },
                etag,
                signal
            );
            // A stored source may change while the server index is being built.
            const currentEtag = await verifyAccount(
                this.library,
                this.source,
                signal
            );
            if (
                signal.aborted ||
                currentEtag !== etag ||
                !validPage(result, kind, page) ||
                result.sourceEtag !== etag
            )
                throw unavailable();
            if (result.stale)
                throw new ProviderUnavailableError(
                    'Server catalogue could not refresh. Retry or choose Use this TV in Settings.'
                );
            // The server's numeric index revision alone can repeat after a
            // restart. A changed verified source generation must invalidate
            // already displayed pages even when that revision is equal.
            const previous = this.revisions.get(kind);
            if (
                previous?.sourceEtag !== etag ||
                previous.serverRevision !== result.revision
            )
                this.revisions.set(kind, {
                    sourceEtag: etag,
                    serverRevision: result.revision,
                    localRevision: (previous?.localRevision ?? 0) + 1,
                });
            const names = new Map(result.categories.map((c) => [c.id, c.name]));
            return {
                items: result.items.map((raw) =>
                    this.local.media(
                        raw,
                        kind,
                        names.get(text(raw.category_id))
                    )
                ),
                total: result.total,
                page,
                pageSize: XTREAM_CATALOGUE_PAGE_SIZE,
                categories: result.categories,
            };
        } catch (error) {
            if (signal.aborted || error instanceof ProviderUnavailableError)
                throw error;
            throw unavailable();
        }
    }
    details(item: Media, signal: AbortSignal) {
        return this.local.details(item, signal);
    }
    episodes(item: Media, signal: AbortSignal) {
        return this.local.episodes(item, signal);
    }
    epg(item: Media, signal: AbortSignal) {
        return this.local.epg(item, signal);
    }
    resolve(item: Media, signal: AbortSignal) {
        return this.local.resolve(item, signal);
    }
    dispose() {
        this.local.dispose();
    }
}
