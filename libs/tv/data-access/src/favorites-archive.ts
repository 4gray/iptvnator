import type { Media, SharedFavoriteEntry, UserData } from '@iptvnator/tv/util';
import {
    activeFavoriteEntries,
    favoriteMedia,
    sameFavorite,
} from './favorites-projection';
import { resolveFavoriteMedia } from './favorites-refs';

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
        const provider = entry.address.content.provider;
        const apply = (media: Media | undefined, member: boolean) => {
            if (!media) return;
            const matches = (item: Media) =>
                sameFavorite(item, media, provider);
            if (!member) favorites = favorites.filter((item) => !matches(item));
            else if (!favorites.some(matches))
                favorites = [...favorites, media];
        };
        const pending = [...(entry.localEdits ?? []), ...entry.record.pending];
        const manual = pending.filter(
            ({ consentGeneration, operation }) =>
                consentGeneration === data.favoritesConsent &&
                !entry.importOperations?.includes(operation.operationId)
        );
        const last = manual[manual.length - 1];
        if (provider !== 'xtream' || !manual.length) {
            if (last || entry.record.conflict)
                apply(
                    favoriteMedia(entry),
                    last?.operation.member ?? entry.record.state.member
                );
            continue;
        }
        const source = data.sources.find(
            ({ libraryId }) => libraryId === entry.address.sourceId
        );
        for (const intent of manual) {
            const { snapshot, member } = intent.operation;
            let media =
                intent.media ??
                (intent === pending[pending.length - 1]
                    ? favoriteMedia(entry)
                    : undefined);
            // Previously persisted edits carry identity hints in the operation snapshot.
            if (!media && source && (snapshot?.tmdbId || snapshot?.releaseYear))
                media =
                    resolveFavoriteMedia(source, entry.address, {
                        ...snapshot,
                        identityConflict: undefined,
                    }) ?? undefined;
            apply(media, member);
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
            localEdits: undefined,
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
