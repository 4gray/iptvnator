import {
    isStalkerRadioItem,
    type StalkerPortalItem,
} from '@iptvnator/shared/interfaces';
import { loadM3uItems, m3uMedia } from './m3u';
import type { ProviderTransport } from './transport';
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
    identity,
    rows,
    text,
    type Kind,
    type Media,
    type Source,
} from '@iptvnator/tv/util';

/** Episodes and local-only sources never produce a shared reference. */
export async function mediaFavoriteReference(
    item: Media,
    source: Source
): Promise<FavoriteReference | null> {
    if (item.kind === 'episode' || !source.libraryId) return null;
    try {
        const reference = await rawReference(item, source);
        if (
            isEmbeddedStalkerFavorite(reference) &&
            !item.raw.sharedReference &&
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
            id: item.providerId,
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
    reference?: FavoriteReference
): FavoriteSnapshot {
    const hints =
        reference?.provider === 'xtream'
            ? xtreamMediaFavoriteHints(item)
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
                ...(categoryId ? { categoryId } : {}),
                ...hints,
                ...(episodes ? { episodes } : {}),
            })
        );
    } catch {
        return episodes ? { episodes } : {};
    }
}

type XtreamFavoriteIdentity = Pick<FavoriteSnapshot, 'tmdbId' | 'releaseYear'>;

export function savedXtreamFavoriteHints(item: Media) {
    return (item.raw.localFavoriteHints ?? item.raw.sharedFavoriteHints) as
        XtreamFavoriteIdentity | undefined;
}

export function xtreamMediaFavoriteHints(item: Media): XtreamFavoriteIdentity {
    const details = rows([item.raw.details])[0];
    const saved = savedXtreamFavoriteHints(item);
    const provider = rows([
        details?.info,
        details?.movie_data,
        details,
        item.raw,
    ]).map(xtreamFavoriteHints);
    return {
        tmdbId: saved?.tmdbId ?? provider.find((hint) => hint.tmdbId)?.tmdbId,
        releaseYear:
            saved?.releaseYear ??
            provider.find((hint) => hint.releaseYear)?.releaseYear ??
            item.year?.match(/^\d{4}(?=$|[-/])/)?.[0],
    };
}

export function xtreamFavoriteIdentityConflicts(
    first?: XtreamFavoriteIdentity,
    second?: XtreamFavoriteIdentity
) {
    return (['tmdbId', 'releaseYear'] as const).some(
        (field) =>
            first?.[field] && second?.[field] && first[field] !== second[field]
    );
}

export function xtreamFavoriteHints(row: Record<string, unknown>) {
    const tmdbId = text(row.tmdb_id ?? row.tmdb).trim();
    return {
        tmdbId:
            /^[1-9]\d*$/.test(tmdbId) && Number.isSafeInteger(Number(tmdbId))
                ? tmdbId
                : undefined,
        releaseYear: text(
            row.year ?? row.release_year ?? row.releasedate ?? row.releaseDate
        )
            .trim()
            .match(/^\d{4}(?=$|[-/])/)?.[0],
    };
}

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
        const url = text(raw.url);
        if (!url.trim())
            throw new Error('Incomplete playlist row. Retry this playlist.');
        index.set((await m3uFavoriteReference(url)).urlHash, raw);
    }
    return index;
}

export class FavoriteM3uCatalogs {
    private inline = new WeakMap<
        Record<string, unknown>[],
        Map<string, Record<string, unknown>>
    >();
    private urls = new Map<
        string,
        { expires: number; index: Map<string, Record<string, unknown>> }
    >();

    async index(
        source: Source,
        transport: ProviderTransport | undefined,
        signal: AbortSignal,
        refresh: boolean
    ) {
        if (source.m3uItems) {
            const cached = this.inline.get(source.m3uItems);
            if (cached) return cached;
            const index = await m3uFavoriteIndex(source.m3uItems, signal);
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
        ]);
        const cached = this.urls.get(key);
        if (!refresh && cached && cached.expires > Date.now())
            return cached.index;
        const index = await m3uFavoriteIndex(
            await loadM3uItems(source, transport, signal),
            signal
        );
        if (this.urls.size >= 8) {
            const oldest = this.urls.keys().next().value;
            if (oldest !== undefined) this.urls.delete(oldest);
        }
        this.urls.set(key, { expires: Date.now() + 5 * 60_000, index });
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
