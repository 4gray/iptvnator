import { favoriteReferenceKey } from '@iptvnator/shared/interfaces/favorites-sync';
import { isStalkerRadioItem } from '@iptvnator/shared/interfaces';
import {
    compatibleMediaIdentity,
    confirmsXtreamFavoriteIdentity,
    sameSeriesIdentity,
    seriesForEpisode,
    favoriteSourceContext,
    stalkerSeriesIdentityKey,
    xtreamId,
    type Media,
    type UserData,
    type Source,
} from '@iptvnator/tv/util';
import {
    xtreamFavoriteIdentityConflicts,
    xtreamMediaFavoriteHints,
    stalkerMediaReference,
} from './favorites-refs';
import {
    episodeViewingKey,
    episodeIdentityKey,
    compatibleEpisodeParent,
    scopeEpisodeViewing,
} from './favorites-episode-viewing';
import {
    replacementViewingKey,
    resolveViewingIdentity,
    viewingIdentitySignature,
    viewingRecords,
    hasChangedViewingSource,
    compatibleViewingIdentity,
    favoriteIncarnation,
    matchesFavoriteIncarnation,
} from './favorites-viewing-identity';

type ViewingIndex = {
    known: Media[];
    owned: { item: Media; updated: number }[];
};

export function hasRetiredViewingSource(
    item: Media,
    data: UserData,
    start?: UserData
) {
    if (hasChangedViewingSource(item, data, start)) return true;
    if (!data.library) return false;
    const selected = item.kind === 'episode' ? seriesForEpisode(item) : item;
    const owner = viewingRecords(data).owners.get(item.id)?.item;
    const previous =
        owner?.kind === 'episode' ? seriesForEpisode(owner) : owner;
    const incarnation =
        (selected && favoriteIncarnation(selected)) ??
        (selected &&
        previous &&
        viewingKey(selected, data) === viewingKey(previous, data) &&
        compatibleMediaIdentity(previous, selected)
            ? previous.raw.sharedFavoriteIncarnation
            : undefined);
    if (typeof incarnation !== 'string') return false;
    const source = data.sources.find((source) => source.id === item.sourceId);
    return (
        !!source?.libraryId &&
        favoriteSourceContext(data, source.libraryId)?.sourceIncarnation !==
            incarnation
    );
}

function viewingKey(item: Media, data: UserData) {
    const provider = data.sources.find(
        (source) => source.id === item.sourceId
    )?.provider;
    return provider === 'stalker'
        ? JSON.stringify([
              item.sourceId,
              (item.kind === 'live'
                  ? null
                  : (stalkerSeriesIdentityKey(item) ??
                    stalkerMediaReference(item))) ?? [
                  item.kind,
                  item.providerId,
                  isStalkerRadioItem(item.raw),
              ],
          ])
        : provider === 'xtream'
          ? xtreamFavoriteKey(item)
          : JSON.stringify([item.sourceId, item.kind, item.providerId]);
}

export function hasAmbiguousXtreamIdentity(item: Media, data: UserData) {
    return matchingViewingIdentity(item, data).ambiguous;
}

export function requiresMovieViewingIdentity(item: Media, data: UserData) {
    if (
        item.kind !== 'movie' ||
        data.sources.find((source) => source.id === item.sourceId)?.provider !==
            'xtream'
    )
        return false;
    const owner = viewingRecords(data).owners.get(item.id)?.item;
    if (!owner || owner.kind !== item.kind || owner.sourceId !== item.sourceId)
        return false;
    const expected = xtreamMediaFavoriteHints(owner);
    const actual = xtreamMediaFavoriteHints(item);
    return (
        !confirmsXtreamFavoriteIdentity(expected, actual) &&
        !xtreamFavoriteIdentityConflicts(expected, actual)
    );
}

const viewingIndexes = new WeakMap<UserData, Map<string, ViewingIndex>>();
function matchingViewingIdentity(item: Media, data: UserData) {
    let index = viewingIndexes.get(data);
    if (!index) {
        index = new Map();
        const seen = new Set<string>();
        const { all, owners } = viewingRecords(data);
        for (const { item } of all) {
            if (item.kind === 'episode') continue;
            const signature = JSON.stringify([
                item.id,
                viewingIdentitySignature(item),
            ]);
            if (seen.has(signature)) continue;
            seen.add(signature);
            const key = viewingKey(item, data);
            const group = index.get(key) ?? { known: [], owned: [] };
            group.known.push(item);
            index.set(key, group);
        }
        for (const [key, group] of index) {
            const ids = new Set(group.known.map((saved) => saved.id));
            for (const id of ids) {
                const owned = owners.get(id);
                if (owned && viewingKey(owned.item, data) === key)
                    group.owned.push(owned);
            }
            group.owned.sort((a, b) => b.updated - a.updated);
        }
        viewingIndexes.set(data, index);
    }
    const group = index.get(viewingKey(item, data));
    const identity = resolveViewingIdentity(
        item,
        group?.known ?? [],
        (first, second) => compatibleViewingIdentity(first, second, data)
    );
    const matches = identity.ambiguous
        ? []
        : (group?.owned ?? []).filter(({ item }) => identity.accepts(item));
    const saved =
        matches.find(({ item: saved }) => saved.id === item.id) ?? matches[0];
    return { ...identity, key: saved?.item.id };
}

/** Existing aliases need one compatible identity; occupied keys retain their owner. */
export function scopeFavoriteViewing(
    item: Media,
    data: UserData,
    reserveEpisodeKey = false
): Media {
    const provider = data.sources.find(
        (source) => source.id === item.sourceId
    )?.provider;
    if (typeof item.viewingBaseId === 'string') {
        const owner = viewingRecords(data).owners.get(item.id)?.item;
        const context = item.kind === 'episode' ? seriesForEpisode(item) : item;
        const saved =
            owner?.kind === 'episode' ? seriesForEpisode(owner) : owner;
        if (
            owner &&
            context &&
            saved &&
            (item.kind !== 'episode' || item.providerId === owner.providerId) &&
            compatibleMediaIdentity(context, saved) &&
            sameFavorite(item, owner, provider)
        )
            return item;
        const { viewingBaseId, ...unscoped } = item;
        item = { ...unscoped, id: viewingBaseId };
        if (item.kind === 'episode')
            return scopeEpisodeViewing(item, data, true);
    }
    if (item.kind === 'episode')
        return scopeEpisodeViewing(item, data, reserveEpisodeKey);
    const identity = matchingViewingIdentity(item, data);
    const original = viewingRecords(data).owners.get(item.id)?.item;
    if (
        !identity.key &&
        !identity.ambiguous &&
        (!original ||
            (viewingKey(original, data) === viewingKey(item, data) &&
                identity.accepts(original)))
    )
        return item;
    const id =
        identity.key ??
        replacementViewingKey(
            item,
            item,
            viewingKey(item, data),
            data,
            identity.ambiguous
        );
    return id === item.id ? item : { ...item, id, viewingBaseId: item.id };
}

export function scopeViewingItems(items: Media[], data: UserData) {
    const group = (item: Media) => {
        const key = item.kind === 'episode' && episodeViewingKey(item, data);
        const parent = key && seriesForEpisode(item);
        return parent
            ? JSON.stringify([key, xtreamMediaFavoriteHints(parent)])
            : undefined;
    };
    const streamsByEpisode = new Map<string, Set<string>>();
    const coordinates = new Map<string, Set<string>>();
    for (const item of items) {
        const key = group(item);
        if (key) {
            const streams = streamsByEpisode.get(key) ?? new Set<string>();
            streams.add(item.providerId);
            streamsByEpisode.set(key, streams);
        }
        const coordinate =
            item.kind === 'episode' && episodeViewingKey(item, data);
        if (coordinate) {
            const base = item.viewingBaseId ?? item.id;
            const choices = coordinates.get(base) ?? new Set<string>();
            choices.add(coordinate);
            coordinates.set(base, choices);
        }
    }
    const visible: Media[] = [];
    const episodeIndexes = new Map<string, number>();
    for (let item of items) {
        const key = group(item);
        if (key && (streamsByEpisode.get(key)?.size ?? 0) > 1)
            item = {
                ...item,
                ambiguousEpisodeCoordinates: true,
            };
        const scoped = scopeFavoriteViewing(
            item,
            data,
            (coordinates.get(item.viewingBaseId ?? item.id)?.size ?? 0) > 1
        );
        const previous =
            scoped.kind === 'episode'
                ? episodeIndexes.get(scoped.id)
                : undefined;
        if (previous !== undefined) visible[previous] = scoped;
        else {
            if (scoped.kind === 'episode')
                episodeIndexes.set(scoped.id, visible.length);
            visible.push(scoped);
        }
    }
    return visible;
}

export const xtreamFavoriteKey = (
    item: Pick<Media, 'sourceId' | 'kind' | 'providerId'>
) =>
    JSON.stringify([
        item.sourceId,
        item.kind,
        xtreamId(item.providerId) ?? item.providerId,
    ]);

export function favoriteEditKey(item: Media, provider?: Source['provider']) {
    if (provider === 'xtream') return xtreamFavoriteKey(item);
    const reference =
        provider === 'stalker' && item.kind !== 'episode'
            ? stalkerMediaReference(item)
            : null;
    return JSON.stringify([
        item.sourceId,
        item.kind,
        reference ? [favoriteReferenceKey(reference)] : item.providerId,
    ]);
}

export function editLocalFavorite(
    data: UserData,
    item: Media,
    member?: boolean
) {
    const provider = data.sources.find(
        (source) => source.id === item.sourceId
    )?.provider;
    const matches = new Set(matchingFavorites(data.favorites, item, provider));
    const desired = member ?? !matches.size;
    if (!provider && !matches.size) return { data, member: desired };
    const favorites = desired
        ? matches.size
            ? data.favorites
            : [...data.favorites, item]
        : matches.size
          ? data.favorites.filter((saved) => !matches.has(saved))
          : data.favorites;
    return {
        data: favorites === data.favorites ? data : { ...data, favorites },
        member: desired,
    };
}

/** Sparse metadata must not turn one archive action into several identities. */
export function matchingFavorites(
    items: Media[],
    item: Media,
    provider: Source['provider'] | undefined
) {
    const scope = favoriteIncarnation(item);
    const scoped = items.filter((saved) =>
        item.raw.localFavoriteArchive === true && typeof scope === 'string'
            ? favoriteIncarnation(saved) === scope
            : matchesFavoriteIncarnation(saved, scope)
    );
    const matches = scoped.filter((saved) =>
        sameFavorite(saved, item, provider)
    );
    if (
        provider !== 'xtream' ||
        item.kind === 'episode' ||
        item.kind === 'live'
    )
        return matches;
    const identity = resolveViewingIdentity(
        item,
        scoped.filter(
            (saved) => xtreamFavoriteKey(saved) === xtreamFavoriteKey(item)
        ),
        (first, second) =>
            !xtreamFavoriteIdentityConflicts(
                xtreamMediaFavoriteHints(first),
                xtreamMediaFavoriteHints(second)
            )
    );
    return identity.ambiguous ? [] : matches.filter(identity.accepts);
}

export function sameFavorite(
    first: Media,
    second: Media,
    provider: Source['provider'] | undefined
): boolean {
    if (first.sourceId !== second.sourceId) return false;
    if (first.kind === 'episode' || second.kind === 'episode') {
        if (first.kind !== second.kind) return false;
        const firstParent = seriesForEpisode(first);
        const secondParent = seriesForEpisode(second);
        if (
            firstParent &&
            secondParent &&
            !sameSeriesIdentity(firstParent, secondParent, provider)
        )
            return false;
        const left = episodeIdentityKey(first, provider);
        const right = episodeIdentityKey(second, provider);
        if (left && right)
            return (
                left === right &&
                compatibleEpisodeParent(first, second) &&
                (first.viewingBaseId || second.viewingBaseId
                    ? first.id === second.id
                    : !(
                          first.ambiguousEpisodeCoordinates ||
                          second.ambiguousEpisodeCoordinates
                      ) || first.providerId === second.providerId)
            );
        if (
            (first.episode !== undefined &&
                second.episode !== undefined &&
                first.episode !== second.episode) ||
            (first.season !== undefined &&
                second.season !== undefined &&
                first.season !== second.season) ||
            (first.parentId &&
                second.parentId &&
                first.parentId !== second.parentId &&
                !(firstParent && secondParent))
        )
            return false;
        return first.id === second.id && first.providerId === second.providerId;
    }
    if (provider === 'xtream')
        return (
            xtreamFavoriteKey(first) === xtreamFavoriteKey(second) &&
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
