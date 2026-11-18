import type { FavoriteSnapshot } from '@iptvnator/shared/interfaces/favorites-sync';
import { rows, text, type Media } from './index';

type XtreamFavoriteIdentity = Pick<FavoriteSnapshot, 'tmdbId' | 'releaseYear'>;

export function confirmsXtreamFavoriteIdentity(
    expected?: XtreamFavoriteIdentity,
    actual?: XtreamFavoriteIdentity
) {
    return (['tmdbId', 'releaseYear'] as const).every(
        (field) => !expected?.[field] || expected[field] === actual?.[field]
    );
}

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
