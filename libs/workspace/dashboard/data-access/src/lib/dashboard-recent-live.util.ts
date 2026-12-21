import type {
    PortalActivityItem,
    PortalRecentItem,
    StalkerPortalItem,
} from '@iptvnator/shared/interfaces';
import {
    buildCollectionUid,
    buildXtreamCollectionUid,
    getLiveCollectionPlaylistNavigation,
    type LiveCollectionPlaylistNavigationSource,
    type UnifiedCollectionItem,
    type WorkspaceNavigationTarget,
} from '@iptvnator/portal/shared/util';

/**
 * Helpers behind the ⋮ menu of "Recently watched live TV" cards: where the
 * channel lives in its own source, and whether it is already a favorite.
 */

type LiveSource = 'xtream' | 'stalker' | 'm3u';

function liveSource(item: Pick<PortalActivityItem, 'source'>): LiveSource {
    return item.source ?? 'm3u';
}

function presentId(value: string | number | null | undefined): string | null {
    if (value === null || value === undefined) return null;
    const text = String(value).trim();
    return text ? text : null;
}

/**
 * Every id a live row can be matched on inside its playlist. `xtream_id` is
 * the provider id for all three sources (the Xtream stream id, the Stalker
 * channel id, the M3U stream URL); an M3U favorite saved by an older build
 * may hold the channel id instead, which the recent row keeps in `id`.
 */
function liveIdentities(item: PortalActivityItem): string[] {
    const source = liveSource(item);
    const ids = source === 'm3u' ? [item.xtream_id, item.id] : [item.xtream_id];
    return ids
        .map(presentId)
        .filter((id): id is string => id !== null)
        .map((id) => `${source}::${item.playlist_id}::${id}`);
}

export function buildLiveFavoriteIdentitySet(
    favorites: readonly PortalActivityItem[]
): ReadonlySet<string> {
    const identities = new Set<string>();
    for (const favorite of favorites) {
        if (favorite.type !== 'live') continue;
        for (const identity of liveIdentities(favorite)) {
            identities.add(identity);
        }
    }
    return identities;
}

export function isRecentLiveItemFavorite(
    item: PortalRecentItem,
    favoriteIdentities: ReadonlySet<string>
): boolean {
    return liveIdentities(item).some((identity) =>
        favoriteIdentities.has(identity)
    );
}

function isStalkerRadio(item: PortalRecentItem): boolean {
    const radio = (item.stalker_item as StalkerPortalItem | undefined)?.radio;
    return radio === true || radio === 1 || radio === '1' || radio === 'true';
}

function recentLiveNavigationSource(
    item: PortalRecentItem
): LiveCollectionPlaylistNavigationSource {
    const source = liveSource(item);
    return {
        sourceType: source,
        playlistId: item.playlist_id,
        contentType: 'live',
        name: item.title,
        logo: item.poster_url ?? null,
        xtreamId: source === 'xtream' ? Number(item.xtream_id) : null,
        streamUrl:
            source === 'm3u' ? (presentId(item.xtream_id) ?? '') : undefined,
        stalkerId: source === 'stalker' ? item.xtream_id : null,
        categoryId: item.category_id,
        stalkerItem: item.stalker_item,
        radio:
            source === 'stalker' && isStalkerRadio(item) ? 'true' : undefined,
    };
}

/**
 * "Open in <source>": the channel inside its playlist's live section, or
 * `null` when the row cannot be located there (then the menu hides it).
 */
export function getRecentLivePlaylistNavigation(
    item: PortalRecentItem
): WorkspaceNavigationTarget | null {
    if (item.type !== 'live') return null;
    return getLiveCollectionPlaylistNavigation(
        recentLiveNavigationSource(item)
    );
}

/** The collection row the shared favorites service adds or removes. */
export function recentLiveCollectionItem(
    item: PortalRecentItem
): UnifiedCollectionItem | null {
    const source = liveSource(item);
    const providerId = presentId(item.xtream_id);
    if (item.type !== 'live' || !providerId) return null;

    const base = {
        name: item.title,
        contentType: 'live' as const,
        sourceType: source,
        playlistId: item.playlist_id,
        playlistName: item.playlist_name ?? '',
        logo: item.poster_url ?? null,
        categoryId: item.category_id,
    };

    if (source === 'xtream') {
        const xtreamId = Number(providerId);
        if (!Number.isFinite(xtreamId) || xtreamId <= 0) return null;
        return {
            ...base,
            uid: buildXtreamCollectionUid(item.playlist_id, 'live', xtreamId),
            xtreamId,
            ...(typeof item.id === 'number' ? { contentId: item.id } : {}),
        };
    }

    if (source === 'stalker') {
        return {
            ...base,
            uid: buildCollectionUid('stalker', item.playlist_id, providerId),
            stalkerId: providerId,
            stalkerItem: item.stalker_item,
            ...(isStalkerRadio(item) ? { radio: 'true' } : {}),
        };
    }

    const channelId = presentId(item.id);
    return {
        ...base,
        uid: buildCollectionUid('m3u', item.playlist_id, providerId),
        streamUrl: providerId,
        ...(channelId && channelId !== providerId ? { channelId } : {}),
    };
}
