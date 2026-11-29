import { resolveXtreamVodPlaybackSource } from '@iptvnator/portal/xtream/client';
import type { XtreamVodDetails } from '@iptvnator/shared/interfaces';
import {
    rows,
    seriesForEpisode,
    findEpisode,
    confirmsXtreamFavoriteIdentity,
    xtreamId,
    type ProviderClient,
    type Media,
} from '@iptvnator/tv/util';
import type { XtreamClient } from '@iptvnator/portal/xtream/client';
import type { FavoriteSnapshot } from '@iptvnator/shared/interfaces/favorites-sync';
import { FavoritesError } from './favorites-error';
import {
    savedXtreamFavoriteHints,
    xtreamFavoriteHints,
    xtreamFavoriteIdentityConflicts,
    xtreamMediaFavoriteHints,
} from './favorites-refs';

function identityConflict() {
    return new FavoritesError(
        'Favorite no longer matches the provider catalog.',
        'identity_conflict'
    );
}

export function xtreamDetailHints(details: Record<string, unknown>) {
    const hints = rows([details, details.movie_data, details.info]).map(
        xtreamFavoriteHints
    );
    return {
        tmdbId: hints.find((hint) => hint.tmdbId)?.tmdbId,
        releaseYear: hints.find((hint) => hint.releaseYear)?.releaseYear,
    };
}

export async function verifyXtreamFavoriteSelection(
    item: Media,
    expected: FavoriteSnapshot | undefined,
    provider: ProviderClient | undefined,
    signal: AbortSignal
): Promise<Media> {
    if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
    const changed = () =>
        new FavoritesError(
            'Movie identity changed. Open its details and retry.',
            'identity_conflict'
        );
    const unconfirmed = () =>
        new FavoritesError(
            'Movie identity could not be confirmed. Open its details and retry.',
            'identity_conflict'
        );
    const hints = xtreamMediaFavoriteHints(item);
    if (xtreamFavoriteIdentityConflicts(expected, hints)) throw changed();
    if (expected && confirmsXtreamFavoriteIdentity(expected, hints))
        return item;
    expected ??= hints;
    if (!provider) throw unconfirmed();
    const detail = await provider.details(item, signal);
    const payload = rows([detail.raw.details])[0];
    if (!payload) throw unconfirmed();
    const scoped = {
        ...item,
        raw: { ...item.raw, localFavoriteHints: expected },
    };
    try {
        if (!validateXtreamFavoriteDetails(scoped, payload)) throw changed();
    } catch (failure) {
        if (
            failure instanceof FavoritesError &&
            failure.code === 'identity_conflict'
        )
            throw changed();
        throw failure;
    }
    if (
        !confirmsXtreamFavoriteIdentity(
            expected,
            xtreamMediaFavoriteHints(detail)
        )
    )
        throw unconfirmed();
    return detail;
}

export function checkXtreamFavoriteRow(
    item: Media,
    row: Record<string, unknown>
) {
    const expected = savedXtreamFavoriteHints(item);
    if (xtreamFavoriteIdentityConflicts(expected, xtreamFavoriteHints(row)))
        throw identityConflict();
}

export function checkXtreamFavoriteRows(
    item: Media,
    catalog: Record<string, unknown>[],
    observed?: FavoriteSnapshot
) {
    let known = xtreamMediaFavoriteHints(item);
    for (const row of catalog) {
        const actual = xtreamFavoriteHints(row);
        if (xtreamFavoriteIdentityConflicts(observed, actual))
            throw identityConflict();
        if (xtreamFavoriteIdentityConflicts(known, actual))
            throw identityConflict();
        known = {
            tmdbId: known.tmdbId ?? actual.tmdbId,
            releaseYear: known.releaseYear ?? actual.releaseYear,
        };
    }
}

export function validateXtreamFavoriteDetails(
    item: Media,
    details: Record<string, unknown>
): boolean {
    const cached = rows([item.raw.details])[0];
    const candidates = rows([
        item.raw,
        cached,
        cached?.movie_data,
        cached?.info,
        details,
        details.movie_data,
        details.info,
    ]);
    const idField = item.kind === 'series' ? 'series_id' : 'stream_id';
    if (
        (item.kind === 'movie' || item.kind === 'series') &&
        candidates.some(
            (row) =>
                Number(
                    row[idField] ??
                        (row === details.movie_data ? row.id : undefined)
                ) > 0 &&
                Number(row[idField] ?? row.id) !== Number(item.providerId)
        )
    )
        return false;

    const source =
        item.kind === 'movie' &&
        resolveXtreamVodPlaybackSource(details as XtreamVodDetails);
    if (source && source.streamId !== Number(item.providerId)) return false;
    checkXtreamFavoriteRow(item, item.raw);
    let expected = xtreamMediaFavoriteHints(item);
    for (const row of candidates) {
        const actual = xtreamFavoriteHints(row);
        if (xtreamFavoriteIdentityConflicts(expected, actual))
            throw identityConflict();
        expected = {
            tmdbId: expected.tmdbId ?? actual.tmdbId,
            releaseYear: expected.releaseYear ?? actual.releaseYear,
        };
    }
    return true;
}

export function xtreamFavoriteCatalogSource(
    item: Media,
    catalog: Record<string, unknown>[],
    observed?: FavoriteSnapshot
) {
    const expectedId = Number(item.providerId);
    const expected = xtreamMediaFavoriteHints(item);
    let fallback: ReturnType<typeof resolveXtreamVodPlaybackSource> = null;
    let confirmed = false;
    let conflict = false;
    let matched = false;
    let selected: ReturnType<typeof resolveXtreamVodPlaybackSource> = null;
    let selectedObserved = false;
    let accepted: FavoriteSnapshot = {};
    for (const row of catalog) {
        if (Number(row.stream_id ?? row.id) !== expectedId) continue;
        matched = true;
        const actual = xtreamFavoriteHints(row);
        if (xtreamFavoriteIdentityConflicts(expected, actual)) {
            if (actual.tmdbId && actual.tmdbId === observed?.tmdbId)
                throw identityConflict();
            conflict = true;
            continue;
        }
        if (xtreamFavoriteIdentityConflicts(observed, actual))
            throw identityConflict();
        const matches =
            (!expected.tmdbId || expected.tmdbId === actual.tmdbId) &&
            (!expected.releaseYear ||
                expected.releaseYear === actual.releaseYear);
        const source = resolveXtreamVodPlaybackSource({
            movie_data: row,
        } as unknown as XtreamVodDetails);
        if (matches) {
            if (xtreamFavoriteIdentityConflicts(accepted, actual))
                throw identityConflict();
            accepted = {
                tmdbId: accepted.tmdbId ?? actual.tmdbId,
                releaseYear: accepted.releaseYear ?? actual.releaseYear,
            };
            confirmed = true;
            const confirmsObserved = confirmsXtreamFavoriteIdentity(
                observed,
                actual
            );
            if (
                source &&
                (!selected || (confirmsObserved && !selectedObserved))
            ) {
                selected = source;
                selectedObserved = confirmsObserved;
            }
        }
        fallback ??= source;
    }
    if (selected)
        return { source: selectedObserved ? selected : null, confirmed: true };
    if (conflict) throw identityConflict();
    return matched
        ? { source: confirmed ? null : fallback, confirmed }
        : undefined;
}

export function confirmXtreamFavoriteDetails(
    item: Media,
    details: Record<string, unknown>
): boolean {
    const expected = xtreamMediaFavoriteHints(item);
    const observed = rows([details, details.movie_data, details.info]).map(
        xtreamFavoriteHints
    );
    // A year alone cannot distinguish conflicting same-ID catalog rows.
    return (
        !!expected.tmdbId &&
        (['tmdbId', 'releaseYear'] as const).every(
            (field) =>
                !expected[field] ||
                observed.some((row) => row[field] === expected[field])
        )
    );
}

export async function verifyXtreamFavoriteCatalog(
    item: Media,
    details: Record<string, unknown>,
    signal: AbortSignal,
    client: XtreamClient,
    catalogs: ReadonlyMap<string, Record<string, unknown>[]>
) {
    if (confirmXtreamFavoriteDetails(item, details))
        return { matched: true, confirmed: true };
    const series = item.kind === 'series';
    const type = series ? 'series' : 'vod';
    const response = await client
        .request(series ? 'get_series' : 'get_vod_streams', {}, signal)
        .catch((failure: unknown) => {
            if (signal.aborted) throw failure;
            return undefined;
        });
    const id = xtreamId(item.providerId);
    const matches = (row: Record<string, unknown>) =>
        id !== undefined &&
        xtreamId((series ? row.series_id : row.stream_id) ?? row.id) === id;
    const catalog = rows(response).filter(matches);
    const observed = xtreamDetailHints(details);
    checkXtreamFavoriteRows(item, catalog, observed);
    const matched = catalog.length > 0;
    if (
        (matched && matchesXtreamFavoriteYear(item, observed)) ||
        catalog.some((row) => {
            const actual = xtreamFavoriteHints(row);
            return (
                !!(series || actual.tmdbId || actual.releaseYear) &&
                confirmsXtreamFavoriteIdentity(
                    xtreamMediaFavoriteHints(item),
                    actual
                )
            );
        })
    )
        return { matched: true, confirmed: true };
    checkXtreamFavoriteRows(
        item,
        (catalogs.get(type) ?? []).filter(matches),
        observed
    );
    return { matched, confirmed: false };
}

function matchesXtreamFavoriteYear(item: Media, observed?: FavoriteSnapshot) {
    const expected = xtreamMediaFavoriteHints(item);
    return (
        !!expected.releaseYear &&
        confirmsXtreamFavoriteIdentity(expected, observed)
    );
}

export async function hydrateXtreamFavoriteEpisode(
    item: Media,
    signal: AbortSignal,
    isVerified: (raw: object) => boolean,
    episodes: (parent: Media, signal: AbortSignal) => Promise<Media[]>
): Promise<Media> {
    if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
    const parent = seriesForEpisode(item);
    if (!parent || !savedXtreamFavoriteHints(parent) || isVerified(item.raw))
        return item;
    const current = findEpisode(item, await episodes(parent, signal), 'xtream');
    if (!current)
        throw new Error('Saved episode is no longer supplied by this series.');
    return { ...current, id: item.id, viewingBaseId: item.viewingBaseId };
}

export async function savedXtreamMovieSource(
    item: Media,
    signal: AbortSignal,
    client: XtreamClient,
    catalogs: ReadonlyMap<string, Record<string, unknown>[]>,
    verified: WeakSet<object>,
    revoked: Set<string>,
    loadDetails: () => Promise<Record<string, unknown>>
) {
    const id = xtreamId(item.providerId) ?? item.providerId;
    const check = <T>(verify: () => T) => {
        if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
        try {
            return verify();
        } catch (failure) {
            if (
                failure instanceof FavoritesError &&
                failure.code === 'identity_conflict'
            )
                revoked.add(id);
            throw failure;
        }
    };
    const details = await loadDetails().catch((failure: unknown) => {
        if (signal.aborted) throw failure;
        return undefined;
    });
    const currentMatches =
        !details || check(() => validateXtreamFavoriteDetails(item, details));
    if (!currentMatches) revoked.add(id);
    const fresh =
        details && currentMatches
            ? resolveXtreamVodPlaybackSource(details as XtreamVodDetails)
            : null;
    if (fresh && details && confirmXtreamFavoriteDetails(item, details))
        return fresh;

    const cached = rows([item.raw.details])[0];
    const loaded =
        !revoked.has(id) &&
        cached &&
        verified.has(cached) &&
        validateXtreamFavoriteDetails(item, cached)
            ? resolveXtreamVodPlaybackSource(cached as XtreamVodDetails)
            : null;
    const archived =
        !revoked.has(id) && item.raw.localFavoriteHints
            ? archivedXtreamMovieSource(item)
            : undefined;
    const catalog = await client
        .request('get_vod_streams', {}, signal)
        .catch((failure: unknown) => {
            if (signal.aborted || (!loaded && !archived)) throw failure;
            return undefined;
        });
    const observed =
        details && currentMatches ? xtreamDetailHints(details) : undefined;
    const selected = check(() =>
        xtreamFavoriteCatalogSource(item, rows(catalog), observed)
    );
    if (selected?.confirmed && selected.source) return selected.source;
    if (
        fresh &&
        selected &&
        (selected.confirmed || matchesXtreamFavoriteYear(item, observed))
    )
        return fresh;
    if (selected || fresh || loaded || archived)
        check(() =>
            xtreamFavoriteCatalogSource(
                item,
                catalogs.get('vod') ?? [],
                observed
            )
        );
    return revoked.has(id) ? null : (loaded ?? archived);
}

function archivedXtreamMovieSource(item: Media) {
    for (const details of rows([
        item.raw.localFavoriteDetails,
        { movie_data: item.raw },
    ])) {
        const source = resolveXtreamVodPlaybackSource(
            details as XtreamVodDetails
        );
        if (!source || source.streamId !== Number(item.providerId)) continue;
        try {
            if (validateXtreamFavoriteDetails(item, details)) return source;
        } catch (failure) {
            if (!(
                failure instanceof FavoritesError &&
                failure.code === 'identity_conflict'
            ))
                throw failure;
        }
    }
    return null;
}
