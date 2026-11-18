import { favoriteReferenceKey } from '@iptvnator/shared/interfaces/favorites-sync';
import {
    compatibleMediaIdentity,
    seriesForEpisode,
    findEpisode,
    stalkerSeriesIdentity,
    xtreamMediaFavoriteHints,
    type Media,
    type UserData,
    type Provider,
} from '@iptvnator/tv/util';
import {
    replacementViewingKey,
    resolveViewingIdentity,
    viewingIdentitySignature,
    viewingRecords,
    type Viewed,
} from './favorites-viewing-identity';

type EpisodeIndex = {
    episodes: Map<string, Viewed[]>;
    parents: Map<string, Media[]>;
};
const indexes = new WeakMap<UserData, EpisodeIndex>();

function episodeScope(item: Media, provider: Provider | undefined) {
    const parent = seriesForEpisode(item);
    if (!parent || (provider !== 'stalker' && provider !== 'xtream'))
        return undefined;
    const reference =
        provider === 'stalker' ? stalkerSeriesIdentity(parent) : undefined;
    if (provider === 'stalker' && !reference) return undefined;
    const parts = [
        item.sourceId,
        provider,
        reference ? favoriteReferenceKey(reference) : parent.providerId,
    ];
    return {
        parent,
        parentKey: JSON.stringify(parts),
        episodeKey:
            Number.isInteger(item.episode) &&
            Number(item.episode) > 0 &&
            Number.isInteger(item.season ?? 1)
                ? JSON.stringify([...parts, item.season ?? 1, item.episode])
                : undefined,
    };
}

export function episodeIdentityKey(
    item: Media,
    provider: Provider | undefined
) {
    return episodeScope(item, provider)?.episodeKey;
}

export function episodeViewingKey(item: Media, data: UserData) {
    return episodeIdentityKey(
        item,
        data.sources.find((source) => source.id === item.sourceId)?.provider
    );
}

function viewedEpisodes(data: UserData) {
    const cached = indexes.get(data);
    if (cached) return cached;
    const index: EpisodeIndex = { episodes: new Map(), parents: new Map() };
    const seen = new Set<string>();
    const identities = new Set<string>();
    const { all, owners } = viewingRecords(data);
    for (const viewed of all) {
        const { item } = viewed;
        if (item.kind !== 'episode') continue;
        const scope = episodeScope(
            item,
            data.sources.find((source) => source.id === item.sourceId)?.provider
        );
        if (!scope) continue;
        const signature = viewingIdentitySignature(scope.parent);
        if (!identities.has(signature)) {
            identities.add(signature);
            const parents = index.parents.get(scope.parentKey) ?? [];
            parents.push(scope.parent);
            index.parents.set(scope.parentKey, parents);
        }
        if (
            !scope.episodeKey ||
            seen.has(item.id) ||
            owners.get(item.id)?.item !== item
        )
            continue;
        seen.add(item.id);
        const matches = index.episodes.get(scope.episodeKey) ?? [];
        matches.push(viewed);
        index.episodes.set(scope.episodeKey, matches);
    }
    for (const matches of index.episodes.values())
        matches.sort((a, b) => b.updated - a.updated);
    indexes.set(data, index);
    return index;
}

export function compatibleEpisodeParent(first: Media, second: Media) {
    const left = seriesForEpisode(first);
    const right = seriesForEpisode(second);
    return !!left && !!right && compatibleMediaIdentity(left, right);
}

export function scopeEpisodeViewing(item: Media, data: UserData): Media {
    const scope = episodeScope(
        item,
        data.sources.find((source) => source.id === item.sourceId)?.provider
    );
    if (!scope?.episodeKey) return item;
    const index = viewedEpisodes(data);
    const identity = resolveViewingIdentity(
        scope.parent,
        index.parents.get(scope.parentKey) ?? []
    );
    const matches = identity.ambiguous
        ? []
        : (index.episodes.get(scope.episodeKey) ?? []).filter(
              ({ item: saved }) => {
                  const parent = seriesForEpisode(saved);
                  return (
                      !!parent &&
                      identity.accepts(parent) &&
                      (!item.ambiguousEpisodeCoordinates ||
                          saved.providerId === item.providerId)
                  );
              }
          );
    const hints = xtreamMediaFavoriteHints(scope.parent);
    const byIdentity = (options: Viewed[]) =>
        options.find(({ item: saved }) => {
            const observed = xtreamMediaFavoriteHints(seriesForEpisode(saved)!);
            return (
                (!hints.tmdbId || hints.tmdbId === observed.tmdbId) &&
                (!hints.releaseYear ||
                    hints.releaseYear === observed.releaseYear)
            );
        }) ?? options[0];
    const exact =
        matches.find(({ item: saved }) => saved.id === item.id) ??
        byIdentity(
            matches.filter(
                ({ item: saved }) => saved.providerId === item.providerId
            )
        ) ??
        (new Set(matches.map(({ item }) => item.providerId)).size === 1
            ? byIdentity(matches)
            : undefined);
    let id = exact?.item.id;
    const original = viewingRecords(data).owners.get(item.id)?.item;
    const originalParent = original && seriesForEpisode(original);
    const legacy =
        original &&
        !identity.ambiguous &&
        !identity.conflicting &&
        !episodeViewingKey(original, data) &&
        original.providerId === item.providerId &&
        findEpisode(original, [item]);
    if (
        !id &&
        (identity.ambiguous ||
            (original &&
                !legacy &&
                (episodeViewingKey(original, data) !== scope.episodeKey ||
                    !originalParent ||
                    !identity.accepts(originalParent))))
    )
        id = replacementViewingKey(
            item,
            scope.parent,
            scope.episodeKey,
            data,
            identity.ambiguous
        );
    return !id || id === item.id
        ? item
        : { ...item, id, viewingBaseId: item.id };
}
