import type { UnifiedCollectionItem } from '@iptvnator/portal/shared/util';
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
    'uid' | 'sourceType' | 'contentType'
>;

/**
 * Xtream and Stalker build a movie or series uid from the provider's own id
 * (`xtream::<playlist>::movie:<id>`), which holds no credentials and survives
 * reloads. M3U favorites are channels only, so they have no list key.
 */
export function vodListKey(item: VodListItem): string | null {
    if (item.contentType !== 'movie' && item.contentType !== 'series')
        return null;
    if (item.sourceType !== 'xtream' && item.sourceType !== 'stalker')
        return null;
    return item.uid || null;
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
