import type { UnifiedCollectionItem } from '@iptvnator/portal/shared/util';
import type {
    ChangedFavoriteChannel,
    ChangedFavoriteTitle,
} from '@iptvnator/services/favorites-events';
import type { StalkerPortalItem } from '@iptvnator/shared/interfaces';
import { stalkerFavoriteReference } from '@iptvnator/shared/interfaces/favorites-sync';
import type { FavoriteChannelFolder } from './favorite-channel-folders.document';

/** A named list of favorite movies and series. Same shape as a channel folder. */
export type FavoriteVodList = FavoriteChannelFolder;

/**
 * Lists of favorite movies and series. Unlike channel folders, a title can
 * be in any number of lists, so a membership holds list ids, not one id.
 */
export interface VodListDocument {
    version: 1;
    lists: FavoriteVodList[];
    memberships: Record<string, string[]>;
}

export const VOD_LISTS_STORAGE_KEY = 'global-favorite-vod-lists-v1';
export const EMPTY_VOD_LISTS: VodListDocument = {
    version: 1,
    lists: [],
    memberships: {},
};

export type VodListItem = Pick<
    UnifiedCollectionItem,
    | 'sourceType'
    | 'playlistId'
    | 'contentType'
    | 'xtreamId'
    | 'stalkerId'
    | 'stalkerItem'
>;

/**
 * Source, playlist, kind and the provider's own id: the same identity a
 * provider store reports when a title leaves favorites from its detail page,
 * plus the Stalker series mode when it is not regular. It holds no credentials. M3U favorites are channels only, so they have none.
 */
export function vodListKey(item: VodListItem): string | null {
    if (item.contentType !== 'movie' && item.contentType !== 'series')
        return null;
    if (!item.playlistId) return null;
    if (item.sourceType === 'xtream') {
        return item.xtreamId == null
            ? null
            : titleKey(
                  'xtream',
                  item.playlistId,
                  item.contentType,
                  item.xtreamId
              );
    }
    if (item.sourceType !== 'stalker') return null;
    const reference = item.stalkerItem
        ? stalkerFavoriteReference(item.stalkerItem as StalkerPortalItem)
        : null;
    if (reference?.kind === 'movie' || reference?.kind === 'series')
        return titleKey(
            'stalker',
            item.playlistId,
            reference.kind,
            reference.id,
            reference.mode
        );
    const id = String(item.stalkerId ?? '').trim();
    return id
        ? titleKey('stalker', item.playlistId, item.contentType, id)
        : null;
}

/** A movie or series on the favorite membership bus, not a channel. */
export function isChangedFavoriteTitle(
    change: ChangedFavoriteChannel | ChangedFavoriteTitle
): change is ChangedFavoriteTitle {
    return (
        'contentType' in change &&
        (change.contentType === 'movie' || change.contentType === 'series')
    );
}

export function changedTitleKey(change: ChangedFavoriteTitle): string {
    return titleKey(
        change.sourceType,
        change.playlistId,
        change.contentType,
        change.sourceType === 'xtream' ? change.xtreamId : change.stalkerId,
        change.sourceType === 'stalker' ? change.stalkerMode : undefined
    );
}

function titleKey(
    sourceType: 'xtream' | 'stalker',
    playlistId: string,
    contentType: 'movie' | 'series',
    id: string | number,
    stalkerMode?: string
): string {
    // Regular, embedded and lazy Stalker series can share one provider id.
    const key = [sourceType, playlistId, contentType, String(id)];
    if (stalkerMode && stalkerMode !== 'regular') key.push(stalkerMode);
    return JSON.stringify(key);
}

export function parseVodListDocument(raw: string | null): VodListDocument {
    if (raw === null) return EMPTY_VOD_LISTS;
    const value = JSON.parse(raw) as VodListDocument | null;
    if (
        value?.version !== 1 ||
        !Array.isArray(value.lists) ||
        !value.lists.every(
            (list) =>
                typeof list?.id === 'string' && typeof list?.name === 'string'
        ) ||
        typeof value.memberships !== 'object' ||
        value.memberships === null ||
        Array.isArray(value.memberships) ||
        !Object.values(value.memberships).every(
            (ids) =>
                Array.isArray(ids) && ids.every((id) => typeof id === 'string')
        )
    ) {
        throw new Error('Invalid favorite lists document');
    }
    return value;
}

/** Adds or removes one list for every key; empty memberships are dropped. */
export function setMembership(
    memberships: Readonly<Record<string, string[]>>,
    keys: readonly string[],
    listId: string,
    member: boolean
): Record<string, string[]> {
    const next = { ...memberships };
    for (const key of keys) {
        const current = next[key] ?? [];
        const ids = member
            ? current.includes(listId)
                ? current
                : [...current, listId]
            : current.filter((id) => id !== listId);
        if (ids.length) next[key] = ids;
        else delete next[key];
    }
    return next;
}
