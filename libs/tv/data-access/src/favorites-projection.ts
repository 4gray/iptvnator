import { activeFavorite, activeFavoriteMatcher } from './favorites-scope';
import { tvStorageKey, type Media, type UserData } from '@iptvnator/tv/util';

const FAVORITE_PROJECTION_KILL_SWITCH =
    'iptvnator.tv.disableFavoritesProjection';

export function favoriteProjectionEnabled(): boolean {
    try {
        return (
            typeof window === 'undefined' ||
            window.localStorage.getItem(
                tvStorageKey(FAVORITE_PROJECTION_KILL_SWITCH)
            ) !== '1'
        );
    } catch {
        return true;
    }
}

/** Shared members with a resolved item; local favorites are never included. */
export function sharedFavoriteMedia(data: UserData): Media[] {
    return Object.values(data.sharedFavorites)
        .filter(
            (entry) => activeFavorite(data, entry) && entry.record.state.member
        )
        .map((entry) => entry.media)
        .filter((media): media is Media => !!media);
}

export function isSharedFavorite(data: UserData, item: Media): boolean {
    return Object.values(data.sharedFavorites).some(
        (entry) =>
            activeFavorite(data, entry) &&
            entry.record.state.member &&
            entry.media?.id === item.id
    );
}

/** Displayed saved state: local favorites, plus shared members in shared mode. */
export function isFavoriteItem(data: UserData, item: Media): boolean {
    const shared =
        data.favoritesMode === 'shared' &&
        Object.values(data.sharedFavorites).find(
            (entry) =>
                activeFavorite(data, entry) && entry.media?.id === item.id
        );
    return shared
        ? shared.record.state.member
        : data.favorites.some((m) => m.id === item.id);
}

/**
 * The favorites projection: local favorites, plus shared members that are not
 * already local and whose source is still linked.
 */
export function favoriteItems(
    data: UserData,
    optimized = favoriteProjectionEnabled()
): Media[] {
    if (data.favoritesMode !== 'shared') return data.favorites;
    if (!optimized)
        return [
            ...data.favorites.filter((item) => isFavoriteItem(data, item)),
            ...sharedFavoriteMedia(data).filter(
                (m) =>
                    data.sources.some((s) => s.id === m.sourceId) &&
                    !data.favorites.some((local) => local.id === m.id)
            ),
        ];
    const active = activeFavoriteMatcher(data);
    const membership = new Map<string, boolean>();
    const localIds = new Set(data.favorites.map((item) => item.id));
    const sourceIds = new Set(data.sources.map((source) => source.id));
    const shared: Media[] = [];
    for (const entry of Object.values(data.sharedFavorites)) {
        if (!active(entry) || !entry.media) continue;
        const media = entry.media;
        // Match the first active record exactly as isFavoriteItem does.
        if (!membership.has(media.id))
            membership.set(media.id, entry.record.state.member);
        if (
            entry.record.state.member &&
            sourceIds.has(media.sourceId) &&
            !localIds.has(media.id)
        )
            shared.push(media);
    }
    return [
        ...data.favorites.filter((item) => membership.get(item.id) !== false),
        ...shared,
    ];
}

export function sharedFavoriteCounts(
    data: UserData,
    optimized = favoriteProjectionEnabled()
) {
    let members = 0;
    let pending = 0;
    let conflicts = 0;
    const active = optimized
        ? activeFavoriteMatcher(data)
        : (entry: UserData['sharedFavorites'][string]) =>
              activeFavorite(data, entry);
    for (const entry of Object.values(data.sharedFavorites)) {
        if (!active(entry)) continue;
        if (entry.record.state.member) members++;
        pending += entry.record.pending.length;
        if (entry.record.conflict) conflicts++;
    }
    return { members, pending, conflicts };
}
