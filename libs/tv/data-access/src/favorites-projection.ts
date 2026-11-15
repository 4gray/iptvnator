import { favoriteReferenceKey } from '@iptvnator/shared/interfaces/favorites-sync';
import {
    stalkerMediaReference,
    xtreamFavoriteIdentityConflicts,
    xtreamMediaFavoriteHints,
} from './favorites-refs';
import {
    identity,
    type Media,
    type Source,
    type UserData,
} from '@iptvnator/tv/util';

export function activeFavoriteEntries(data: UserData) {
    if (data.favoritesMode !== 'shared' || !data.library) return [];
    const sources = new Map(
        data.sources.map((source) => [source.libraryId, source])
    );
    return Object.entries(data.sharedFavorites).filter(
        ([, { address, media }]) => {
            const source = sources.get(address.sourceId);
            const context = data.sharedFavoriteContexts[address.sourceId];
            return (
                address.instanceId === data.library?.instanceId &&
                address.sourceIncarnation === context?.sourceIncarnation &&
                source?.provider === address.content.provider &&
                (!media || media.sourceId === source.id)
            );
        }
    );
}

export function sharedFavoriteMedia(data: UserData): Media[] {
    return activeFavoriteEntries(data)
        .map(([, { record, media }]) =>
            record.state.member && !record.state.snapshot?.identityConflict
                ? media
                : undefined
        )
        .filter((media): media is Media => !!media);
}

export function isSharedFavorite(data: UserData, item: Media): boolean {
    const provider = data.sources.find(
        (source) => source.id === item.sourceId
    )?.provider;
    return sharedFavoriteMedia(data).some((media) =>
        sameFavorite(media, item, provider)
    );
}

/** Shared state takes precedence for items it knows; local copies remain intact. */
export function favoriteItems(data: UserData): Media[] {
    if (data.favoritesMode !== 'shared') return data.favorites;
    const visible = new Map<string, Media>();
    const localStalker = new Map<string, Media>();
    const localM3u = new Map<string, Media[]>();
    const sources = new Map(data.sources.map((source) => [source.id, source]));
    for (let item of data.favorites) {
        const source = sources.get(item.sourceId);
        const reference =
            source?.provider === 'stalker' && item.kind !== 'episode'
                ? stalkerMediaReference(item)
                : undefined;
        if (source && reference?.kind === 'radio')
            item = {
                ...item,
                id: identity(source, 'live', `radio:${item.providerId}`),
            };
        visible.set(item.id, item);
        if (reference)
            localStalker.set(
                JSON.stringify([
                    item.sourceId,
                    favoriteReferenceKey(reference),
                ]),
                item
            );
        if (source?.provider === 'm3u') {
            const key = JSON.stringify([item.sourceId, item.providerId]);
            const matches = localM3u.get(key) ?? [];
            matches.push(item);
            localM3u.set(key, matches);
        }
    }
    for (const [, { address, record, media }] of activeFavoriteEntries(data)) {
        if (
            address.content.provider === 'xtream' &&
            record.state.snapshot?.identityConflict
        ) {
            const source = data.sources.find(
                (candidate) => candidate.libraryId === address.sourceId
            );
            if (source) {
                const id = identity(
                    source,
                    address.content.kind,
                    address.content.id
                );
                const local = visible.get(id);
                if (
                    local &&
                    !xtreamFavoriteIdentityConflicts(
                        xtreamMediaFavoriteHints(local),
                        record.state.snapshot
                    )
                )
                    visible.delete(id);
            }
            continue;
        }
        if (!media) continue;
        if (address.content.provider === 'm3u') {
            if (
                !record.state.member &&
                !record.base.revision &&
                !record.pending.length
            )
                continue;
            const matches = localM3u.get(
                JSON.stringify([media.sourceId, media.providerId])
            );
            for (const item of matches ?? []) visible.delete(item.id);
            if (record.state.member) visible.set(media.id, media);
            continue;
        }
        const local =
            address.content.provider === 'stalker'
                ? localStalker.get(
                      JSON.stringify([
                          media.sourceId,
                          favoriteReferenceKey(address.content),
                      ])
                  )
                : visible.get(media.id);
        const matches =
            local && sameFavorite(local, media, address.content.provider);
        if (record.state.member) {
            if (matches) {
                visible.set(local.id, {
                    ...local,
                    raw: {
                        ...local.raw,
                        ...(address.content.provider === 'xtream'
                            ? {
                                  sharedFavoriteHints:
                                      media.raw.sharedFavoriteHints,
                              }
                            : {}),
                        ...(address.content.provider === 'stalker'
                            ? {
                                  sharedReference: address.content,
                                  sharedFavoriteResolved: false,
                              }
                            : {}),
                    },
                });
            } else visible.set(media.id, media);
        } else if (
            (!local || matches) &&
            (record.base.revision || record.pending.length)
        ) {
            visible.delete(local?.id ?? media.id);
        }
    }
    return [...visible.values()];
}

export function sharedFavoriteCounts(data: UserData) {
    let members = 0;
    let pending = 0;
    let conflicts = 0;
    for (const [, { record }] of activeFavoriteEntries(data)) {
        if (record.state.member) members++;
        pending += record.pending.filter(
            (intent) => intent.consentGeneration === data.favoritesConsent
        ).length;
        if (record.conflict) conflicts++;
    }
    return { members, pending, conflicts };
}

export function sameFavorite(
    first: Media,
    second: Media,
    provider: Source['provider'] | undefined
): boolean {
    if (first.sourceId !== second.sourceId) return false;
    if (provider === 'xtream')
        return (
            first.id === second.id &&
            !xtreamFavoriteIdentityConflicts(
                xtreamMediaFavoriteHints(first),
                xtreamMediaFavoriteHints(second)
            )
        );
    if (provider === 'stalker') {
        const left = stalkerMediaReference(first);
        const right = stalkerMediaReference(second);
        if (left && right)
            return (
                first.kind === second.kind &&
                favoriteReferenceKey(left) === favoriteReferenceKey(right)
            );
    }
    return (
        first.id === second.id ||
        (provider === 'm3u' &&
            !!first.providerId &&
            first.raw.url === first.providerId &&
            second.raw.url === first.providerId &&
            second.providerId === first.providerId)
    );
}
