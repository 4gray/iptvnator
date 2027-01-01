import {
    resolveStalkerArtwork,
    stalkerArtworkCandidates,
    stalkerCoverMatch,
} from '@iptvnator/portal/stalker/client';
import type { TmdbMatchChoice } from '@iptvnator/shared/tmdb-runtime';
import type {
    PortalActivityItem,
    StalkerCoverMatch,
} from '@iptvnator/shared/interfaces';

interface SavedArtworkOptions {
    readonly stalkerBase: () => string;
    readonly tmdbChoice: () => TmdbMatchChoice | null | undefined;
    readonly imageFailed: (url: string) => boolean;
}

interface SavedArtwork {
    readonly url: string;
    readonly source: 'history' | 'favorite';
}

export function selectDashboardSavedArtwork(
    item: PortalActivityItem,
    { stalkerBase, tmdbChoice, imageFailed }: SavedArtworkOptions
): SavedArtwork | undefined {
    const saved =
        typeof item.poster_url === 'string' ? item.poster_url.trim() : '';
    if (item.source !== 'stalker' || item.type === 'live') {
        return saved && !imageFailed(saved)
            ? { url: saved, source: 'history' }
            : undefined;
    }

    let base: string | undefined;
    const available = (url: string, match?: StalkerCoverMatch) => {
        if (match) {
            const choice = tmdbChoice();
            const matches =
                choice === null
                    ? match.mode === 'automatic'
                    : choice?.mode === 'manual' &&
                      choice.tmdbId === match.tmdbId;
            if (matches && !imageFailed(url)) return url;
            url = match.original ?? '';
        }
        if (!url) return undefined;
        const normalized = resolveStalkerArtwork((base ??= stalkerBase()), url);
        return normalized && !imageFailed(normalized) ? normalized : undefined;
    };

    const stalker = item.stalker_item;
    const favorite = stalker?.favoriteArtwork;
    const candidates = stalker ? stalkerArtworkCandidates(stalker) : [saved];
    if (favorite?.fillsCover) candidates.shift();
    for (const candidate of candidates) {
        if (typeof candidate !== 'string') continue;
        const url = candidate.trim();
        const artwork = available(
            url,
            stalker && stalkerCoverMatch(stalker, url)
        );
        if (artwork) return { url: artwork, source: 'history' };
    }

    const favoriteCover =
        favorite && available(favorite.url, favorite.tmdbMatch);
    return favoriteCover
        ? { url: favoriteCover, source: 'favorite' }
        : undefined;
}
