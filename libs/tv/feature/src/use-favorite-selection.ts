import {
    favoriteItems,
    matchingFavorites,
    scopeFavoriteSelection,
    verifyXtreamFavoriteSelection,
    xtreamMediaFavoriteHints,
    type UserDataRepository,
} from '@iptvnator/tv/data-access';
import type { Media, ProviderClient, UserData } from '@iptvnator/tv/util';
import type { useUserData } from './user-data';
import { ownsLibrary, ownsSource } from './favorites-network';

export function useFavoriteSelection(
    repo: UserDataRepository,
    provider: { current?: ProviderClient },
    local: Pick<ReturnType<typeof useUserData>, 'favorite' | 'favoriteNotice'>,
    toggle: (
        item: Media,
        start: UserData,
        desired?: boolean
    ) => Promise<boolean>
) {
    return async function edit(item: Media, desired?: false) {
        const start = repo.data;
        const source = start.sources.find(
            (source) => source.id === item.sourceId
        );
        const shared =
            start.favoritesMode === 'shared' &&
            !!start.library &&
            !!source?.libraryId &&
            item.kind !== 'episode';
        try {
            if (source?.provider === 'xtream' && item.kind === 'movie') {
                const known = matchingFavorites(
                    favoriteItems(start),
                    item,
                    'xtream'
                ).map(xtreamMediaFavoriteHints);
                if (known.length)
                    item = scopeFavoriteSelection(
                        await verifyXtreamFavoriteSelection(
                            item,
                            {
                                tmdbId: known.find((hint) => hint.tmdbId)
                                    ?.tmdbId,
                                releaseYear: known.find(
                                    (hint) => hint.releaseYear
                                )?.releaseYear,
                            },
                            start.activeId === source.id
                                ? provider.current
                                : undefined,
                            new AbortController().signal
                        ),
                        repo.data
                    );
            }
            if (
                (shared && !ownsLibrary(repo.data, start)) ||
                (source && !ownsSource(repo.data, source))
            )
                return;
            if (!shared || !(await toggle(item, start, desired)))
                await local.favorite(item, desired);
            local.favoriteNotice.clearError('Retry favorite identity');
        } catch (failure) {
            local.favoriteNotice.setError(
                failure instanceof Error
                    ? failure.message
                    : 'Favorite identity could not be confirmed. Check the source and retry.',
                () => void edit(item, desired),
                'Retry favorite identity'
            );
        }
    };
}
