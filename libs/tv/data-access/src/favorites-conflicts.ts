import type { SharedFavoriteEntry, UserData } from '@iptvnator/tv/util';
import { activeFavoriteEntries, favoriteMedia } from './favorites-projection';
import { latestFavoriteBase } from './favorites-archive';
import { queueFavorite } from './favorites-sync';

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
        !record.conflict &&
        !favoriteMedia(entry)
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
    choice: boolean | 'remove'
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
                record: { base, state: base, pending: [] },
            },
        },
    };
    const context = data.sharedFavoriteContexts[address.sourceId];
    const source = data.sources.find(
        (candidate) => candidate.libraryId === address.sourceId
    );
    const member = choice === true && record.state.member;
    if (choice === false || !context || !source || base.member === member)
        return cleared;
    return queueFavorite(
        cleared,
        source,
        favoriteMedia(entry) ?? record.state.snapshot,
        member,
        context,
        address.content,
        data.favoritesConsent,
        data.favoritesDeviceId
    ).data;
}
