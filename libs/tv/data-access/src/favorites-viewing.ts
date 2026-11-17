import {
    seriesForEpisode,
    type Media,
    type UserData,
} from '@iptvnator/tv/util';
import {
    savedXtreamFavoriteHints,
    xtreamFavoriteIdentityConflicts,
    xtreamMediaFavoriteHints,
} from './favorites-refs';

/** A reused provider ID must not take the original title's resume record. */
export function scopeFavoriteViewing(item: Media, data: UserData): Media {
    if (
        data.sources.find((source) => source.id === item.sourceId)?.provider !==
            'xtream' ||
        item.kind === 'live'
    )
        return item;
    if (typeof item.raw.favoriteViewingBaseId === 'string') return item;
    const parent = item.kind === 'episode' ? seriesForEpisode(item) : item;
    if (!parent) return item;
    const hints =
        savedXtreamFavoriteHints(parent) ?? xtreamMediaFavoriteHints(parent);
    if (!hints.tmdbId && !hints.releaseYear) return item;
    const base = item.id;
    const keys = [
        [base, hints.tmdbId ?? null, hints.releaseYear ?? null],
        [base, hints.tmdbId ?? null, null],
        [base, null, hints.releaseYear ?? null],
    ].map((parts) => JSON.stringify(parts));
    const key =
        keys.find((key) => {
            const saved = data.positions[key]?.item;
            const parent =
                saved?.kind === 'episode' ? seriesForEpisode(saved) : saved;
            return (
                parent &&
                !xtreamFavoriteIdentityConflicts(
                    hints,
                    xtreamMediaFavoriteHints(parent)
                )
            );
        }) ?? keys[0];
    const original =
        data.positions[base]?.item ??
        data.history.find((progress) => progress.item.id === base)?.item ??
        data.favorites.find((saved) => saved.id === base);
    const originalParent =
        original?.kind === 'episode' ? seriesForEpisode(original) : original;
    if (
        !data.positions[key] &&
        (!originalParent ||
            !xtreamFavoriteIdentityConflicts(
                hints,
                xtreamMediaFavoriteHints(originalParent)
            ))
    )
        return item;
    return {
        ...item,
        id: key,
        raw: { ...item.raw, favoriteViewingBaseId: base },
    };
}

export const xtreamFavoriteKey = (
    item: Pick<Media, 'sourceId' | 'kind' | 'providerId'>
) => JSON.stringify([item.sourceId, item.kind, item.providerId]);
