import type { SharedFavoriteEntry, Source, UserData } from '@iptvnator/tv/util';
import { userDataOwner } from './profile-runtime-owner';

export const favoriteContextKey = (instanceId: string, sourceId: string) =>
    JSON.stringify([instanceId, sourceId]);

/** Retained rows from disconnected libraries or replaced sources stay inactive. */
export function activeFavorite(data: UserData, entry: SharedFavoriteEntry) {
    const address = entry.address;
    return (
        address.scope === 'shared' &&
        !!data.library &&
        address.instanceId === data.library.instanceId &&
        data.sources.some(
            (source) =>
                source.libraryId === address.sourceId &&
                source.provider === address.content.provider &&
                (!entry.media || source.id === entry.media.sourceId)
        ) &&
        data.sharedFavoriteContexts[
            favoriteContextKey(address.instanceId, address.sourceId)
        ]?.sourceIncarnation === address.sourceIncarnation
    );
}

/** Async work may only publish under the consent and connection that started it. */
export function sameFavoriteScope(
    current: UserData,
    start: UserData,
    source?: Source
) {
    return (
        userDataOwner(current) === userDataOwner(start) &&
        current.favoritesMode === 'shared' &&
        current.favoritesConsent === start.favoritesConsent &&
        !!current.library &&
        !!start.library &&
        current.library.instanceId === start.library.instanceId &&
        current.library.url === start.library.url &&
        current.library.token === start.library.token &&
        (!source ||
            current.sources.some(
                (candidate) =>
                    candidate.id === source.id &&
                    candidate.libraryId === source.libraryId &&
                    candidate.provider === source.provider &&
                    candidate.url === source.url &&
                    candidate.username === source.username &&
                    candidate.macAddress === source.macAddress
            ))
    );
}

/** Old consent cannot retain optimistic work when sharing is enabled again. */
export function clearFavoriteIntents(data: UserData) {
    const entries: UserData['sharedFavorites'] = {};
    for (const [key, entry] of Object.entries(data.sharedFavorites)) {
        entries[key] = {
            ...entry,
            record: {
                ...entry.record,
                state: entry.record.base,
                pending: [],
                conflict: undefined,
            },
        };
    }
    return entries;
}
