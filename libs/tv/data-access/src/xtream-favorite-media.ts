import { resolveXtreamVodPlaybackSource } from '@iptvnator/portal/xtream/client';
import type { XtreamVodDetails } from '@iptvnator/shared/interfaces';
import {
    alignXtreamMovieFavoriteHints,
    rows,
    seriesForEpisode,
    findEpisode,
    confirmsXtreamFavoriteIdentity,
    confirmsXtreamFavoriteEvidence,
    confirmXtreamFavoriteDetails,
    confirmedXtreamMovieDates,
    confirmsLocalXtreamMovieDetailYear,
    keepsLocalXtreamCatalogYear,
    shouldCompareXtreamDetailReleaseYear,
    xtreamCatalogMovieHints,
    xtreamDetailHints,
    xtreamFavoriteMovieDateAliases,
    xtreamId,
    type ProviderClient,
    type Media,
    type XtreamMovieDates,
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

export function xtreamFavoriteIdentityConflict() {
    return new FavoritesError(
        'Favorite no longer matches the provider catalog.',
        'identity_conflict'
    );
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
    const hints = alignXtreamMovieFavoriteHints(item, expected);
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
            alignXtreamMovieFavoriteHints(detail, expected)
        )
    )
        throw unconfirmed();
    return detail;
}

export function checkXtreamFavoriteRows(
    item: Media,
    catalog: Record<string, unknown>[],
    observed?: FavoriteSnapshot,
    dates?: XtreamMovieDates
) {
    let known = xtreamMediaFavoriteHints(item);
    for (const row of catalog) {
        const actual =
            item.kind === 'movie'
                ? xtreamCatalogMovieHints(row, dates)
                : xtreamFavoriteHints(row);
        if (xtreamFavoriteIdentityConflicts(observed, actual))
            throw xtreamFavoriteIdentityConflict();
        if (xtreamFavoriteIdentityConflicts(known, actual))
            throw xtreamFavoriteIdentityConflict();
        known = {
            tmdbId: known.tmdbId ?? actual.tmdbId,
            releaseYear: known.releaseYear ?? actual.releaseYear,
        };
    }
}

export function validateXtreamFavoriteDetails(
    item: Media,
    details: Record<string, unknown>,
    linkedSource = false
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
    const checkDetailYear = shouldCompareXtreamDetailReleaseYear(
        item,
        details,
        linkedSource
    );
    let expected = xtreamMediaFavoriteHints(item);
    const confirmedDetailYear = confirmsLocalXtreamMovieDetailYear(
        item,
        details
    );
    const dateAliases = xtreamFavoriteMovieDateAliases(item, details, cached);
    for (const row of candidates) {
        const actual =
            row === item.raw && item.kind === 'movie'
                ? xtreamCatalogMovieHints(row)
                : xtreamFavoriteHints(row);
        if (
            (!checkDetailYear && (row !== item.raw || item.kind === 'movie')) ||
            (confirmedDetailYear && row === item.raw) ||
            dateAliases?.has(row)
        )
            actual.releaseYear = undefined;
        if (xtreamFavoriteIdentityConflicts(expected, actual))
            throw xtreamFavoriteIdentityConflict();
        expected = {
            tmdbId: expected.tmdbId ?? actual.tmdbId,
            releaseYear: expected.releaseYear ?? actual.releaseYear,
        };
    }
    return true;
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
    const dates = confirmedXtreamMovieDates(item, details);
    if (dates) observed.releaseYear = dates.releaseYear;
    else if (keepsLocalXtreamCatalogYear(item, observed))
        observed.releaseYear = undefined;
    checkXtreamFavoriteRows(item, catalog, observed, dates);
    const matched = catalog.length > 0;
    const expected = xtreamMediaFavoriteHints(item);
    if (
        catalog.some((row) => {
            const actual = series
                ? xtreamFavoriteHints(row)
                : xtreamCatalogMovieHints(row, dates);
            return (
                !!(
                    series ||
                    actual.tmdbId ||
                    actual.releaseYear ||
                    expected.releaseYear
                ) && confirmsXtreamFavoriteEvidence(expected, actual, observed)
            );
        })
    )
        return { matched: true, confirmed: true };
    checkXtreamFavoriteRows(
        item,
        (catalogs.get(type) ?? []).filter(matches),
        observed,
        dates
    );
    return { matched, confirmed: false };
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
