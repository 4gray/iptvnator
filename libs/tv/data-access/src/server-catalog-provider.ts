import {
    XTREAM_CATALOGUE_PAGE_SIZE,
    type XtreamCataloguePage,
} from '@iptvnator/shared/interfaces';
import type {
    Catalog,
    CatalogSort,
    CategoryProjection,
    CatalogSync,
    Kind,
    Media,
    ProviderClient,
    Source,
} from '@iptvnator/tv/util';
import { text } from '@iptvnator/tv/util';
import { ProviderUnavailableError } from './gateway';
import {
    unavailable,
    supportedSelection,
    selectionPageMatches,
    catalogueFailure,
    catalogueTerms,
} from './server-catalog-selection';
import { ServerCatalogueLibrary } from './server-catalogue-library';
import { sameLibrarySource } from './library-sources';
import type { XtreamProvider } from './xtream';
import { ServerCatalogueRequests } from './server-catalogue-requests';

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
    private readonly requests = new ServerCatalogueRequests();
    private readonly updating = new Map<Kind, Promise<boolean>>();
    private readonly updates = new Map<Kind, CatalogSync>();
    private readonly forceEpoch = new Map<Kind, number>();
    private readonly listeners = new Set<() => void>();
    private disposed = false;
    private fencedAuthority?: { etag: string; categorySelection: boolean };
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
        await this.authority(signal);
        return this.local.connect(signal);
    }
    private async authority(signal: AbortSignal) {
        if (!this.library || signal.aborted || this.disposed)
            throw unavailable();
        if (this.fencedAuthority)
            return { ...this.fencedAuthority, fenced: true };
        const capability = await this.library.catalogueAuthority(signal);
        if (!capability.catalogue) throw unavailable();
        const etag = await verifyAccount(this.library, this.source, signal);
        if (capability.fenced)
            this.fencedAuthority = {
                etag,
                categorySelection: capability.categorySelection,
            };
        return {
            etag,
            fenced: capability.fenced,
            categorySelection: capability.categorySelection,
        };
    }
    sync(kind: Kind): CatalogSync | undefined {
        return kind === 'episode'
            ? undefined
            : (this.updates.get(kind) ?? {
                  savedAt: 0,
                  state: 'current',
                  saved: true,
              });
    }
    watch(listener: () => void) {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
    }
    private notify() {
        this.listeners.forEach((listener) => listener());
    }
    update(kind: Kind): Promise<boolean> {
        if (kind === 'episode' || this.disposed) return Promise.resolve(false);
        const existing = this.updating.get(kind);
        if (existing) return existing;
        const old = this.sync(kind)!;
        this.updates.set(kind, {
            ...old,
            state: 'updating',
            failure: undefined,
        });
        const promise = this.requests
            .run(new AbortController().signal, (signal) =>
                this.readPage(kind, '', 0, '', signal, 'recent', true)
            )
            .then(
                () => {
                    if (this.disposed) return false;
                    this.updates.set(kind, {
                        savedAt: Date.now(),
                        state: 'current',
                        saved: true,
                    });
                    return true;
                },
                () => {
                    if (!this.disposed)
                        this.updates.set(kind, {
                            ...old,
                            state: 'failed',
                            failure: { reason: 'server', at: Date.now() },
                        });
                    return false;
                }
            )
            .finally(() => {
                this.updating.delete(kind);
                if (!this.disposed) this.notify();
            });
        this.updating.set(kind, promise);
        this.notify();
        return promise;
    }
    catalogCategories(kind: Kind, signal: AbortSignal) {
        return this.local.catalogCategories(kind, signal);
    }
    catalog(
        kind: Kind,
        category: string,
        page: number,
        query: string,
        signal: AbortSignal,
        sort: CatalogSort = 'recent',
        selection?: CategoryProjection,
        savedSeriesId?: string
    ): Promise<Catalog> {
        return this.requests.run(signal, (ownedSignal) =>
            this.readPage(
                kind,
                category,
                page,
                query,
                ownedSignal,
                sort,
                false,
                selection,
                savedSeriesId
            )
        );
    }
    private async readPage(
        kind: Kind,
        category: string,
        page: number,
        query: string,
        signal: AbortSignal,
        sort: CatalogSort,
        refresh: boolean,
        selection?: CategoryProjection,
        savedSeriesId?: string
    ): Promise<Catalog> {
        if (kind === 'episode')
            throw new Error('Episodes are opened from a series.');
        const epoch = this.forceEpoch.get(kind) ?? 0;
        try {
            if (!this.library) throw unavailable();
            const { etag, fenced, categorySelection } =
                await this.authority(signal);
            const scoped =
                fenced && categorySelection
                    ? selection
                    : await supportedSelection(this.library, selection, signal);
            const terms = catalogueTerms(
                query,
                categorySelection ? savedSeriesId : undefined
            );
            const result = await this.library.catalogue(
                this.source.libraryId!,
                {
                    kind,
                    category,
                    page,
                    ...terms,
                    sort: kind === 'live' ? 'provider' : sort,
                    limit: XTREAM_CATALOGUE_PAGE_SIZE,
                    refresh,
                    ...(scoped
                        ? {
                              scope: scoped.scope,
                              categorySelectionEtag: scoped.etag,
                          }
                        : {}),
                },
                etag,
                signal,
                fenced
            );
            // A stored source may change while the server index is being built.
            const currentEtag = fenced
                ? etag
                : await verifyAccount(this.library, this.source, signal);
            if (
                signal.aborted ||
                currentEtag !== etag ||
                !validPage(result, kind, page) ||
                result.sourceEtag !== etag ||
                (terms.ids && result.lookup !== true) ||
                !selectionPageMatches(result, scoped)
            )
                throw unavailable();
            // Browsing keeps the server's last list while the provider is down;
            // only an explicit update reports the failed refresh.
            if (refresh && result.stale)
                throw new ProviderUnavailableError(
                    'Server catalogue could not refresh. Retry or choose Use this TV in Settings.'
                );
            this.trackRevision(kind, etag, result.revision, epoch, refresh);
            const names = new Map(result.categories.map((c) => [c.id, c.name]));
            return {
                items: result.items.map((raw) =>
                    this.local.media(
                        // Keep temporary artwork out of persisted parent snapshots.
                        terms.ids
                            ? {
                                  series_id: raw.series_id,
                                  name: raw.name ?? raw.title,
                              }
                            : raw,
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
            this.fencedAuthority = undefined;
            throw catalogueFailure(error, signal, selection);
        }
    }
    private trackRevision(
        kind: Kind,
        etag: string,
        revision: number,
        epoch: number,
        refresh: boolean
    ) {
        // The server's numeric index revision alone can repeat after a
        // restart. A changed verified source generation must invalidate
        // already displayed pages even when that revision is equal.
        const previous = this.revisions.get(kind);
        if (
            !refresh &&
            epoch !== (this.forceEpoch.get(kind) ?? 0) &&
            (previous?.sourceEtag !== etag ||
                previous.serverRevision !== revision)
        )
            throw new ProviderUnavailableError(
                'Server catalogue changed; retry loading.'
            );
        if (refresh) this.forceEpoch.set(kind, epoch + 1);
        if (
            previous?.sourceEtag !== etag ||
            previous.serverRevision !== revision
        )
            this.revisions.set(kind, {
                sourceEtag: etag,
                serverRevision: revision,
                localRevision: (previous?.localRevision ?? 0) + 1,
            });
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
        this.disposed = true;
        this.fencedAuthority = undefined;
        this.requests.dispose();
        this.listeners.clear();
        this.local.dispose();
    }
}
