import type { Media, SharedFavoriteEntry, UserData } from '@iptvnator/tv/util';
import {
    activeFavoriteEntries,
    favoriteMedia,
    sameFavorite,
} from './favorites-projection';

export const latestFavoriteBase = (entry: SharedFavoriteEntry) =>
    entry.record.conflict &&
    entry.record.conflict.revision > entry.record.base.revision
        ? entry.record.conflict
        : entry.record.base;

/** Preserve unsent manual changes locally without granting future delivery. */
export function restoreLocalFavoriteEdits(
    data: UserData,
    entries = activeFavoriteEntries(data)
): UserData {
    let favorites = data.favorites;
    for (const [, entry] of entries) {
        const intent = entry.record.pending
            .filter(
                ({ consentGeneration, operation }) =>
                    consentGeneration === data.favoritesConsent &&
                    !entry.importOperations?.includes(operation.operationId)
            )
            .pop();
        const media = favoriteMedia(entry);
        if ((!intent && !entry.record.conflict) || !media) continue;
        const matches = (item: Media) =>
            sameFavorite(item, media, entry.address.content.provider);
        if (intent ? intent.operation.member : entry.record.state.member) {
            if (!favorites.some(matches)) favorites = [...favorites, media];
        } else {
            favorites = favorites.filter((item) => !matches(item));
        }
    }
    return { ...data, favorites };
}

export function retireFavoriteContexts(
    data: UserData,
    sourceIds: string[]
): UserData {
    if (!sourceIds.length) return data;
    const retired = new Set(sourceIds);
    const entries = activeFavoriteEntries(data).filter(([, { address }]) =>
        retired.has(address.sourceId)
    );
    const archived = restoreLocalFavoriteEdits(data, entries);
    const sharedFavorites = { ...archived.sharedFavorites };
    const sharedFavoriteContexts = { ...archived.sharedFavoriteContexts };
    for (const id of retired) delete sharedFavoriteContexts[id];
    for (const [key, entry] of entries) {
        if (!entry.record.pending.length && !entry.record.conflict) continue;
        const base = latestFavoriteBase(entry);
        sharedFavorites[key] = {
            ...entry,
            editMedia: undefined,
            importOperations: undefined,
            record: {
                ...entry.record,
                state: base,
                base,
                pending: [],
                conflict: undefined,
            },
        };
    }
    return { ...archived, sharedFavorites, sharedFavoriteContexts };
}
