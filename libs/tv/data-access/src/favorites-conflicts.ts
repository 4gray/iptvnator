import { favoriteSourceContext } from '@iptvnator/tv/util';
import {
    favoriteAddressKey,
    type FavoriteReference,
} from '@iptvnator/shared/interfaces/favorites-sync';
import type {
    Media,
    SharedFavoriteEntry,
    Source,
    UserData,
} from '@iptvnator/tv/util';
import { activeFavoriteEntries, favoriteMedia } from './favorites-projection';
import { latestFavoriteBase } from './favorites-archive';
import { queueFavorite } from './favorites-sync';
import {
    mediaFavoriteReference,
    xtreamFavoriteIdentityConflicts,
} from './favorites-refs';
import { matchesFavoriteIncarnation } from './favorites-viewing-identity';

export function favoriteRecord(
    data: UserData,
    sourceId: string,
    sourceIncarnation: string | undefined,
    content: FavoriteReference
) {
    if (!data.library || sourceIncarnation === undefined) return;
    const key = favoriteAddressKey({
        instanceId: data.library.instanceId,
        scope: 'shared',
        sourceId,
        sourceIncarnation,
        content,
    });
    return data.sharedFavorites[key]?.record;
}

export async function findLocalM3uFavorite(
    favorites: Media[],
    source: Source,
    content: Extract<FavoriteReference, { provider: 'm3u' }>,
    incarnation: string
) {
    for (const item of favorites) {
        if (
            item.sourceId !== source.id ||
            !matchesFavoriteIncarnation(item, incarnation)
        )
            continue;
        const local = await mediaFavoriteReference(item, source);
        if (local?.provider === 'm3u' && local.urlHash === content.urlHash)
            return item;
    }
    return undefined;
}

function conflictingIdentity(entry: SharedFavoriteEntry) {
    return (
        entry.address.content.provider === 'xtream' &&
        entry.record.state.member &&
        entry.record.conflict?.member &&
        xtreamFavoriteIdentityConflicts(
            entry.record.state.snapshot,
            entry.record.conflict.snapshot
        )
    );
}

function unavailableReason(entry: SharedFavoriteEntry) {
    const { address, record } = entry;
    if (!record.state.member) return undefined;
    if (
        address.content.provider === 'xtream' &&
        record.state.snapshot?.identityConflict
    )
        return 'The provider changed this favorite’s identity.';
    if (
        address.content.provider === 'm3u' &&
        entry.m3uMissing &&
        !record.conflict
    )
        return 'This favorite is unavailable from its playlist.';
    return undefined;
}

export function favoriteDecisions(data: UserData) {
    return activeFavoriteEntries(data)
        .map(([key, entry]) => {
            const { address, record } = entry;
            const unavailable = unavailableReason(entry);
            if (!record.conflict && !unavailable) return undefined;
            const content = address.content;
            const identity =
                content.provider === 'm3u'
                    ? `M3U · ${content.urlHash.slice(0, 12)}`
                    : `${content.provider} · ${content.kind} · ${content.id}`;
            return {
                key,
                unavailable,
                differentIdentity: conflictingIdentity(entry),
                serverTitle: record.conflict?.snapshot?.title,
                title:
                    record.state.snapshot?.title ||
                    record.base.snapshot?.title ||
                    favoriteMedia(entry)?.title ||
                    identity,
                source: data.sources.find(
                    (source) => source.libraryId === address.sourceId
                )?.name,
                localMember: record.state.member,
                serverMember: record.base.member,
            };
        })
        .filter((entry) => entry !== undefined);
}

export function resolveFavoriteConflict(
    data: UserData,
    key: string,
    choice: boolean | 'remove',
    localMatch?: Media
): UserData {
    const entry = data.sharedFavorites[key];
    if (
        !entry ||
        !activeFavoriteEntries(data).some(([active]) => active === key)
    )
        return data;
    const { address, record } = entry;
    if (choice === 'remove') {
        if (!unavailableReason(entry)) return data;
    } else if (!record.conflict) return data;
    const base = latestFavoriteBase(entry);
    const cleared = {
        ...data,
        sharedFavorites: {
            ...data.sharedFavorites,
            [key]: {
                ...entry,
                editMedia: undefined,
                importOperations: undefined,
                localEdits:
                    choice === true && address.content.provider === 'xtream'
                        ? [
                              ...(entry.localEdits ?? []),
                              ...record.pending.filter(
                                  ({ operation }) =>
                                      !entry.importOperations?.includes(
                                          operation.operationId
                                      )
                              ),
                          ]
                        : undefined,
                record: { base, state: base, pending: [] },
            },
        },
    };
    const context = favoriteSourceContext(data, address.sourceId);
    const source = data.sources.find(
        (candidate) => candidate.libraryId === address.sourceId
    );
    const member = choice === true && record.state.member;
    const replaceConflictingIdentity =
        choice === true &&
        address.content.provider === 'xtream' &&
        (!member || !!conflictingIdentity(entry));
    if (
        choice === false ||
        !context ||
        !source ||
        (base.member === member && !replaceConflictingIdentity)
    )
        return cleared;
    return queueFavorite(
        cleared,
        source,
        favoriteMedia(entry) ?? localMatch ?? record.state.snapshot,
        member,
        context,
        address.content,
        data.favoritesConsent,
        data.favoritesDeviceId,
        { replaceConflictingIdentity }
    ).data;
}
