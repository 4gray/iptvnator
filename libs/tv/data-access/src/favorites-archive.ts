import {
    applyFavoriteOperation,
    type FavoriteState,
    type FavoriteSourceContext,
} from '@iptvnator/shared/interfaces/favorites-sync';
import { createRandomId } from '@iptvnator/shared/interfaces';
import type { Media, SharedFavoriteEntry, UserData } from '@iptvnator/tv/util';
import { favoriteSourceContext } from '@iptvnator/tv/util';
import {
    activeFavoriteEntries,
    favoriteMedia,
    matchingFavorites,
} from './favorites-projection';
import { resolveFavoriteMedia } from './favorites-refs';
import { matchesFavoriteIncarnation } from './favorites-viewing-identity';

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
        const {
            content: { provider },
            sourceIncarnation,
        } = entry.address;
        const apply = (media: Media | undefined, member: boolean) => {
            if (!media) return;
            const scope = favorites.filter((item) =>
                matchesFavoriteIncarnation(item, sourceIncarnation)
            );
            const matches = new Set(matchingFavorites(scope, media, provider));
            if (!member) {
                favorites = favorites.filter((item) => !matches.has(item));
                return;
            }
            const stamp = (item: Media) =>
                item.raw.sharedFavoriteIncarnation === sourceIncarnation
                    ? item
                    : {
                          ...item,
                          raw: {
                              ...item.raw,
                              sharedFavoriteIncarnation: sourceIncarnation,
                          },
                      };
            favorites = matches.size
                ? favorites.map((item) =>
                      matches.has(item) ? stamp(item) : item
                  )
                : [...favorites, stamp(media)];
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

export function discardFavoriteIntents(data: UserData): UserData {
    const sharedFavorites = { ...data.sharedFavorites };
    let changed = false;
    for (const [key, entry] of Object.entries(sharedFavorites)) {
        const pending = entry.record.pending;
        const live = pending.filter(
            (intent) => intent.consentGeneration === data.favoritesConsent
        );
        if (
            live.length === pending.length &&
            !(entry.localEdits?.length && !data.favoritesConsent) &&
            !(entry.record.conflict && !data.favoritesConsent)
        )
            continue;
        changed = true;
        const base = latestFavoriteBase(entry);
        sharedFavorites[key] = {
            ...entry,
            editMedia: live.length ? (favoriteMedia(entry) ?? null) : undefined,
            localEdits: data.favoritesConsent ? entry.localEdits : undefined,
            importOperations: entry.importOperations?.filter((id) =>
                live.some(({ operation }) => operation.operationId === id)
            ),
            record: {
                ...entry.record,
                base,
                state: projectPending(base, live),
                pending: live,
                conflict: undefined,
            },
        };
    }
    return changed ? { ...data, sharedFavorites } : data;
}

/** Drop only projections superseded by a verified incarnation in this library. */
export function pruneReplacedFavorites(
    sharedFavorites: UserData['sharedFavorites'],
    contexts: UserData['sharedFavoriteContexts'],
    instanceId: string | undefined
) {
    let pruned = false;
    for (const [key, { address }] of Object.entries(sharedFavorites)) {
        const current = contexts[address.sourceId];
        if (
            current?.sourceId === address.sourceId &&
            address.instanceId === instanceId &&
            address.sourceIncarnation !== current.sourceIncarnation
        ) {
            delete sharedFavorites[key];
            pruned = true;
        }
    }
    return pruned;
}

export function mergeFavoriteProjection(
    data: UserData,
    sharedFavorites: UserData['sharedFavorites'],
    context: FavoriteSourceContext
): UserData {
    const previous = favoriteSourceContext(data, context.sourceId);
    let changed =
        pruneReplacedFavorites(
            sharedFavorites,
            { [context.sourceId]: context },
            data.library?.instanceId
        ) ||
        previous?.sourceIncarnation !== context.sourceIncarnation ||
        previous?.provider !== context.provider;
    for (const [key, entry] of Object.entries(sharedFavorites)) {
        const current = data.sharedFavorites[key];
        if (entry === current) continue;
        if (current && JSON.stringify(entry) === JSON.stringify(current))
            sharedFavorites[key] = current;
        else changed = true;
    }
    return changed
        ? {
              ...data,
              sharedFavorites,
              sharedFavoriteContexts: {
                  ...data.sharedFavoriteContexts,
                  [context.sourceId]: context,
              },
          }
        : data;
}

export function setFavoriteConsent(
    data: UserData,
    shared: boolean,
    consent: string
): UserData {
    return discardFavoriteIntents({
        ...(shared ? data : restoreLocalFavoriteEdits(data)),
        favoritesMode: shared ? 'shared' : 'local',
        favoritesConsent: consent,
        favoritesDeviceId: data.favoritesDeviceId || createRandomId(),
    });
}

export function projectPending(
    base: FavoriteState,
    pending: SharedFavoriteEntry['record']['pending']
): FavoriteState {
    return pending.reduce(
        (state, { operation }) =>
            applyFavoriteOperation(state, {
                ...operation,
                expectedRevision: state.revision,
            }).state,
        base
    );
}
