import { resolveXtreamVodPlaybackSource } from '@iptvnator/portal/xtream/client';
import type { XtreamVodDetails } from '@iptvnator/shared/interfaces';
import { rows, type Media } from '@iptvnator/tv/util';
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

export function checkXtreamFavoriteRow(
    item: Media,
    row: Record<string, unknown>
) {
    const expected = savedXtreamFavoriteHints(item);
    if (xtreamFavoriteIdentityConflicts(expected, xtreamFavoriteHints(row)))
        throw identityConflict();
}

export function validateXtreamFavoriteDetails(
    item: Media,
    details: Record<string, unknown>
): boolean {
    if (!savedXtreamFavoriteHints(item)) return true;
    const candidates = rows([details, details.movie_data, details.info]);
    const idField = item.kind === 'series' ? 'series_id' : 'stream_id';
    if (
        (item.kind === 'movie' || item.kind === 'series') &&
        candidates.some(
            (row) =>
                row[idField] != null &&
                Number(row[idField]) !== Number(item.providerId)
        )
    )
        return false;

    for (const row of rows([
        item.raw,
        details,
        details.movie_data,
        details.info,
    ]))
        checkXtreamFavoriteRow(item, row);
    return true;
}

export function xtreamFavoriteCatalogSource(
    item: Media,
    catalog: Record<string, unknown>[]
) {
    const expectedId = Number(item.providerId);
    const expected = xtreamMediaFavoriteHints(item);
    let fallback: ReturnType<typeof resolveXtreamVodPlaybackSource> = null;
    let conflict = false;
    let matched = false;
    let confirmed = false;
    for (const row of catalog) {
        if (Number(row.stream_id ?? row.id) !== expectedId) continue;
        matched = true;
        const actual = xtreamFavoriteHints(row);
        if (xtreamFavoriteIdentityConflicts(expected, actual)) {
            conflict = true;
            continue;
        }
        if (
            (!expected.tmdbId || expected.tmdbId === actual.tmdbId) &&
            (!expected.releaseYear ||
                expected.releaseYear === actual.releaseYear)
        )
            confirmed = true;
        const source = resolveXtreamVodPlaybackSource({
            movie_data: row,
        } as unknown as XtreamVodDetails);
        if (confirmed && source) return { source, confirmed: true };
        fallback ??= source;
    }
    if (conflict && !confirmed) throw identityConflict();
    return matched ? { source: fallback, confirmed } : undefined;
}

export function confirmXtreamFavoriteDetails(
    item: Media,
    details: Record<string, unknown>
): boolean {
    const expected = xtreamMediaFavoriteHints(item);
    const observed = rows([details, details.movie_data, details.info]).map(
        xtreamFavoriteHints
    );
    return (['tmdbId', 'releaseYear'] as const).every(
        (field) =>
            !expected[field] ||
            observed.some((row) => row[field] === expected[field])
    );
}
