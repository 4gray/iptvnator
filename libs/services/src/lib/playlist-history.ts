import {
    isM3uRecentlyViewedItem,
    normalizeStalkerDate,
    stalkerProviderId,
    type Playlist,
    type PlaylistRecentlyViewedItem,
} from '@iptvnator/shared/interfaces';
import { stalkerFavoriteReference } from '@iptvnator/shared/interfaces/favorites-sync';
import type {
    HistoryPlaylistAction,
    HistoryPlaylistBridge,
} from '../history-events';
import { DEFAULT_PERSONAL_SCOPE } from '@iptvnator/shared/interfaces/profiles';
import {
    activePersonalScope,
    refuseProfileState,
} from './profiles/active-scope';

function normalizePortalRecentIdentity(value: unknown): string {
    const raw = String(value ?? '').trim();
    if (!raw) return '';
    return raw.includes(':') ? raw.split(':')[0] : raw;
}

function getPlaylistRecentIdentity(item: PlaylistRecentlyViewedItem): string {
    if (isM3uRecentlyViewedItem(item))
        return String(item.url ?? item.id ?? '').trim();
    return normalizePortalRecentIdentity(stalkerProviderId(item ?? {}));
}

function matchesPlaylistRecentIdentity(
    item: PlaylistRecentlyViewedItem,
    expectedIdentity: string | number
): boolean {
    const expectedRaw = String(expectedIdentity ?? '').trim();
    if (!expectedRaw) return false;
    return (
        getPlaylistRecentIdentity(item) ===
        (isM3uRecentlyViewedItem(item)
            ? expectedRaw
            : normalizePortalRecentIdentity(expectedRaw))
    );
}

/**
 * Portal ids repeat across kinds (a live channel and a movie can both be
 * "42"), so a touch requires a compatible kind and series mode. Older
 * untyped snapshots still match by id alone. An untyped removal must
 * never delete a typed row.
 */
function compatiblePortalRecentType(
    left: PlaylistRecentlyViewedItem,
    right: PlaylistRecentlyViewedItem,
    action: 'touch' | 'remove'
): boolean {
    if (isM3uRecentlyViewedItem(left) || isM3uRecentlyViewedItem(right))
        return true;
    const leftRef = stalkerFavoriteReference(left);
    const rightRef = stalkerFavoriteReference(right);
    if (!leftRef) return true;
    if (!rightRef) return action === 'touch';
    return leftRef.kind === rightRef.kind && leftRef.mode === rightRef.mode;
}

export function sortedPlaylistHistory(
    playlist: Playlist
): PlaylistRecentlyViewedItem[] {
    const items = playlist?.recentlyViewed;
    if (!Array.isArray(items)) return [];
    return [...items].sort(
        (a, b) =>
            new Date(normalizeStalkerDate(b.added_at ?? '')).getTime() -
            new Date(normalizeStalkerDate(a.added_at ?? '')).getTime()
    );
}

/** Called inside the playlist write queue; history actions load this module on demand. */
export async function mutatePlaylistHistory(
    playlist: Playlist,
    action: HistoryPlaylistAction,
    bridge: HistoryPlaylistBridge,
    persist: (playlist: Playlist) => Promise<Playlist>
): Promise<Playlist> {
    if (bridge.active()) {
        const synced = await bridge.mutate(playlist, action);
        if (synced) return synced;
    }
    // The playlist archive is the household's: a profile never writes through it.
    if (activePersonalScope() !== DEFAULT_PERSONAL_SCOPE)
        throw refuseProfileState();
    let recentlyViewed: PlaylistRecentlyViewedItem[] | undefined;
    switch (action.kind) {
        case 'touch': {
            const nowIso = new Date().toISOString();
            const recentItems = Array.isArray(playlist.recentlyViewed)
                ? (playlist.recentlyViewed as PlaylistRecentlyViewedItem[])
                : [];
            const existingIndex = recentItems.findIndex(
                (recentItem) =>
                    matchesPlaylistRecentIdentity(
                        recentItem,
                        getPlaylistRecentIdentity(action.item)
                    ) &&
                    compatiblePortalRecentType(recentItem, action.item, 'touch')
            );
            const existingItem =
                existingIndex >= 0 ? recentItems[existingIndex] : null;
            recentlyViewed = [
                {
                    ...(existingItem ?? {}),
                    ...action.item,
                    added_at: nowIso,
                },
                ...recentItems.filter((_, index) => index !== existingIndex),
            ];
            break;
        }
        case 'remove':
            recentlyViewed = (
                playlist.recentlyViewed as PlaylistRecentlyViewedItem[]
            )?.filter(
                (item) =>
                    !action.identities.some((identity) => {
                        if (typeof identity !== 'object')
                            return matchesPlaylistRecentIdentity(
                                item,
                                identity
                            );
                        if (isM3uRecentlyViewedItem(identity))
                            return (
                                isM3uRecentlyViewedItem(item) &&
                                item.url === identity.url
                            );
                        if (isM3uRecentlyViewedItem(item)) return false;
                        const id = stalkerProviderId(identity);
                        return (
                            id !== '' &&
                            stalkerProviderId(item) === id &&
                            compatiblePortalRecentType(item, identity, 'remove')
                        );
                    })
            );
            break;
        case 'clear':
            recentlyViewed = [];
    }
    return persist({ ...playlist, recentlyViewed });
}
