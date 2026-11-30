import {
    isStalkerRadioItem,
    type StalkerPortalItem,
} from '@iptvnator/shared/interfaces';
import { loadM3uItems, m3uMedia } from './m3u';
import { withRequestDeadline, type ProviderTransport } from './transport';
import {
    m3uFavoriteReference,
    parseFavoriteReference,
    parseFavoriteSnapshot,
    stalkerFavoriteReference,
    type FavoriteAddress,
    type FavoriteReference,
    type FavoriteSnapshot,
} from '@iptvnator/shared/interfaces/favorites-sync';
import {
    alignXtreamMovieFavoriteHints,
    identity,
    xtreamId,
    text,
    type Kind,
    type Media,
    type Source,
} from '@iptvnator/tv/util';

/** Episodes and local-only sources never produce a shared reference. */
export async function mediaFavoriteReference(
    item: Media,
    source: Source,
    { requireEpisodeList = false } = {}
): Promise<FavoriteReference | null> {
    if (item.kind === 'episode' || !source.libraryId) return null;
    try {
        const reference = await rawReference(item, source);
        if (
            isEmbeddedStalkerFavorite(reference) &&
            (requireEpisodeList || !item.raw.sharedReference) &&
            !favoriteEpisodeNumbers(item)
        )
            return null;
        return reference ? parseFavoriteReference(reference) : null;
    } catch {
        return null;
    }
}

export function isEmbeddedStalkerFavorite(
    reference?: FavoriteReference | null
) {
    return (
        reference?.provider === 'stalker' &&
        reference.kind === 'series' &&
        reference.mode === 'embedded'
    );
}

function favoriteEpisodeNumbers(item: Media): number[] | undefined {
    if (!Array.isArray(item.raw.series)) return undefined;
    const episodes = item.raw.series
        .filter(
            (value) => typeof value === 'string' || typeof value === 'number'
        )
        .map(Number)
        .filter((value) => Number.isSafeInteger(value) && value > 0);
    return episodes.length && episodes.length <= 2000 ? episodes : undefined;
}

async function rawReference(
    item: Media,
    source: Source
): Promise<FavoriteReference | null> {
    if (source.provider === 'xtream') {
        if (!['live', 'movie', 'series'].includes(item.kind)) return null;
        return {
            provider: 'xtream',
            kind: item.kind as 'live' | 'movie' | 'series',
            id: xtreamId(item.providerId) ?? item.providerId,
        };
    }
    if (source.provider === 'stalker') return stalkerMediaReference(item);
    if (source.provider === 'm3u' && item.providerId)
        return m3uFavoriteReference(item.providerId);
    return null;
}

export function stalkerMediaReference(item: Media, streamFirst = false) {
    const raw = item.raw as StalkerPortalItem;
    const origin = item.raw.origin;
    const type =
        origin === 'itv' || origin === 'series' || origin === 'vod'
            ? origin
            : undefined;
    const candidate =
        item.raw.sharedReference ??
        stalkerFavoriteReference({
            ...raw,
            id:
                streamFirst && text(raw.stream_id).trim()
                    ? raw.stream_id
                    : raw.id,
            favoriteContentType:
                raw.favoriteContentType ??
                (isStalkerRadioItem(raw) ? 'radio' : type),
        });
    if (!candidate) return null;
    try {
        const reference = parseFavoriteReference(candidate);
        return reference.provider === 'stalker' ? reference : null;
    } catch {
        return null;
    }
}

export function favoriteSnapshotWithoutUrls(
    snapshot: FavoriteSnapshot
): FavoriteSnapshot {
    const { title, categoryId, ...metadata } = snapshot;
    const url = /(?:[a-z][a-z\d+.-]*:)?\/\/[^\s/]/i;
    return {
        ...metadata,
        ...(title && !url.test(title) ? { title } : {}),
        ...(categoryId && !url.test(categoryId) ? { categoryId } : {}),
    };
}

export function mediaFavoriteSnapshot(
    item: Media,
    reference?: FavoriteReference,
    existing?: FavoriteSnapshot
): FavoriteSnapshot {
    const hints =
        reference?.provider === 'xtream'
            ? alignXtreamMovieFavoriteHints(item, existing)
            : {
                  tmdbId: text(item.metadata?.tmdbId) || undefined,
                  releaseYear: item.year?.match(/^\d{4}(?=$|[-/])/)?.[0],
              };
    const episodes = isEmbeddedStalkerFavorite(reference)
        ? favoriteEpisodeNumbers(item)
        : undefined;
    const categoryId =
        (reference?.provider === 'stalker' && item.kind === 'live'
            ? text(item.raw.tv_genre_id).trim()
            : '') || item.category;
    let category: FavoriteSnapshot = {};
    try {
        category = parseFavoriteSnapshot({ categoryId });
    } catch {
        // Provider category IDs are optional.
    }
    try {
        return parseFavoriteSnapshot(
            favoriteSnapshotWithoutUrls({
                title:
                    Array.from(item.title, (character) =>
                        character.charCodeAt(0) < 32 ? ' ' : character
                    )
                        .join('')
                        .trim()
                        .slice(0, 512) || undefined,
                ...category,
                ...hints,
                ...(episodes ? { episodes } : {}),
            })
        );
    } catch {
        return episodes ? { episodes } : {};
    }
}

export function favoriteEditSnapshot(
    item: Media | FavoriteSnapshot | undefined,
    reference: FavoriteReference,
    existing?: FavoriteSnapshot
) {
    if (!item) return undefined;
    return 'sourceId' in item
        ? mediaFavoriteSnapshot(item, reference, existing)
        : favoriteSnapshotWithoutUrls(item);
}

export {
    savedXtreamFavoriteHints,
    xtreamMediaFavoriteHints,
    xtreamFavoriteIdentityConflicts,
    xtreamFavoriteHints,
} from '@iptvnator/tv/util';

/** The requested catalog kind encoded in a Stalker media identity. */
function stalkerCatalogKind(
    reference: Extract<FavoriteReference, { provider: 'stalker' }>
): Kind | 'radio' {
    if (reference.kind === 'radio') return 'radio';
    if (reference.kind === 'series')
        return reference.mode === 'regular' ? 'series' : 'movie';
    return reference.kind === 'movie' ? 'movie' : 'live';
}

/** Minimal provider row fields so saved Stalker commands resolve identically. */
function stalkerRaw(
    reference: Extract<FavoriteReference, { provider: 'stalker' }>,
    snapshot?: FavoriteSnapshot
): Record<string, unknown> {
    const id = reference.id;
    const kind = reference.kind;
    if (kind === 'series') {
        const origin = reference.mode === 'regular' ? 'series' : 'vod';
        return {
            id,
            movie_id: id,
            ...(reference.mode === 'embedded'
                ? { series: snapshot?.episodes ?? [] }
                : {}),
            ...(reference.mode === 'lazy' ? { is_series: true } : {}),
            stream_type: 'movie',
            origin,
            favoriteContentType: origin,
        };
    }
    if (kind === 'movie')
        return {
            id,
            movie_id: id,
            stream_type: 'movie',
            origin: 'vod',
            favoriteContentType: 'vod',
            category_id: 'vod',
        };
    return {
        id,
        stream_id: id,
        stream_type: 'live',
        origin: 'itv',
        favoriteContentType: kind === 'radio' ? 'radio' : 'itv',
        category_id: kind === 'radio' ? 'radio' : 'itv',
        ...(kind === 'radio' ? { radio: 'true' } : {}),
    };
}

/**
 * Rebuilds a playable TV item from a shared favorite. Provider detail and
 * episode hydration happen through the normal open/play paths; an M3U item
 * additionally needs its playlist URL matched by hash.
 */
export function resolveFavoriteMedia(
    source: Source,
    address: FavoriteAddress,
    snapshot?: FavoriteSnapshot
): Media | null {
    const reference = address.content;
    const title =
        snapshot?.title ||
        ('id' in reference ? `${reference.kind} ${reference.id}` : '');
    if (snapshot?.identityConflict) return null;
    if (reference.provider === 'xtream')
        return {
            id: identity(source, reference.kind, reference.id),
            sourceId: source.id,
            providerId: reference.id,
            kind: reference.kind,
            title,
            category: snapshot?.categoryId,
            year: snapshot?.releaseYear,
            raw: {
                sharedFavoriteHints: {
                    tmdbId: snapshot?.tmdbId,
                    releaseYear: snapshot?.releaseYear,
                },
            },
        };
    if (reference.provider === 'stalker') {
        const catalogKind = stalkerCatalogKind(reference);
        return {
            id: identity(
                source,
                reference.kind === 'radio' ? 'live' : reference.kind,
                `${catalogKind}:${reference.id}`
            ),
            sourceId: source.id,
            providerId: reference.id,
            kind: reference.kind === 'radio' ? 'live' : reference.kind,
            title,
            category: snapshot?.categoryId,
            year: snapshot?.releaseYear,
            raw: {
                ...stalkerRaw(reference, snapshot),
                sharedReference: reference,
            },
        };
    }
    return null;
}

/**
 * M3U identity is one-way hashed; indexing hashes every playlist URL once so
 * each shared favorite costs a single lookup instead of a full scan.
 */
export async function m3uFavoriteIndex(
    items: Record<string, unknown>[],
    signal: AbortSignal
): Promise<Map<string, Record<string, unknown>>> {
    const index = new Map<string, Record<string, unknown>>();
    for (const raw of items) {
        if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
        const url = raw.url;
        if (typeof url !== 'string' || !url.trim())
            throw new Error('Incomplete playlist row. Retry this playlist.');
        index.set((await m3uFavoriteReference(url)).urlHash, raw);
    }
    return index;
}

export class FavoriteM3uCatalogs {
    private generations = new Map<string, number>();
    private inline = new WeakMap<
        Record<string, unknown>[],
        Map<string, Record<string, unknown>>
    >();
    private urls = new Map<
        string,
        {
            sourceId: string;
            expires: number;
            index: Map<string, Record<string, unknown>>;
        }
    >();

    invalidate(source: Source) {
        this.generations.set(source.id, this.generation(source) + 1);
        if (source.m3uItems) this.inline.delete(source.m3uItems);
        for (const cached of this.urls.values())
            if (cached.sourceId === source.id) cached.expires = 0;
    }
    generation(source: Source) {
        return this.generations.get(source.id) ?? 0;
    }
    async index(
        source: Source,
        transport: ProviderTransport | undefined,
        signal: AbortSignal,
        refresh: boolean,
        context?: Pick<
            FavoriteAddress,
            'instanceId' | 'sourceId' | 'sourceIncarnation'
        >
    ) {
        const generation = this.generation(source);
        const current = () => {
            if (signal.aborted || generation !== this.generation(source))
                throw new DOMException(
                    'Playlist lookup was superseded.',
                    'AbortError'
                );
        };
        if (source.m3uItems) {
            const cached = this.inline.get(source.m3uItems);
            if (cached) return cached;
            const index = await m3uFavoriteIndex(source.m3uItems, signal);
            current();
            this.inline.set(source.m3uItems, index);
            return index;
        }
        if (!transport)
            throw new Error('Connect a provider backend for URL playlists.');
        const key = JSON.stringify([
            transport.backend,
            source.id,
            source.url,
            source.userAgent,
            context?.instanceId,
            context?.sourceId,
            context?.sourceIncarnation,
        ]);
        const cached = this.urls.get(key);
        if (!refresh && cached && cached.expires > Date.now())
            return cached.index;
        const playlist = await withRequestDeadline(signal, 35_000, (download) =>
            loadM3uItems(source, transport, download)
        );
        const index = await m3uFavoriteIndex(playlist, signal);
        current();
        const now = Date.now();
        for (const [id, entry] of this.urls)
            if (entry.expires <= now) this.urls.delete(id);
        // Keep unexpired entries so a sequential scan with overflow can reuse them.
        if (this.urls.has(key) || this.urls.size < 8)
            this.urls.set(key, {
                sourceId: source.id,
                expires: now + 5 * 60_000,
                index,
            });
        return index;
    }
}

export function resolveM3uFavoriteMedia(
    source: Source,
    address: FavoriteAddress,
    index: Map<string, Record<string, unknown>>
): Media | null {
    if (address.content.provider !== 'm3u') return null;
    const raw = index.get(address.content.urlHash);
    return raw ? m3uMedia(source, raw) : null;
}
