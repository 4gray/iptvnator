import {
    compatibleMediaIdentity,
    confirmsXtreamFavoriteIdentity,
    seriesForEpisode,
    findEpisode,
    episodeStreamId,
    stalkerSeriesIdentityKey,
    stalkerSeriesIdentity,
    xtreamMediaFavoriteHints,
    xtreamId,
    type Media,
    type UserData,
    type Provider,
} from '@iptvnator/tv/util';
import {
    replacementViewingKey,
    resolveViewingIdentity,
    viewingIdentitySignature,
    viewingRecords,
    compatibleViewingIdentity,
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
        provider === 'stalker' ? stalkerSeriesIdentityKey(parent) : undefined;
    if (provider === 'stalker' && !reference) return undefined;
    const mode =
        provider === 'stalker'
            ? stalkerSeriesIdentity(parent)?.mode
            : undefined;
    const regular = mode === 'regular';
    const parts = [
        item.sourceId,
        provider,
        reference ??
            (provider === 'xtream'
                ? (xtreamId(parent.providerId) ?? parent.providerId)
                : parent.providerId),
    ];
    const coordinates: (number | string)[] = regular
        ? ['regular', item.providerId]
        : [item.season ?? 1];
    if (mode === 'lazy') coordinates.push(item.providerId);
    const streamId = episodeStreamId(item, provider);
    return {
        parent,
        regular,
        parentKey: JSON.stringify(parts),
        streamId,
        streamKey: JSON.stringify([...parts, 'stream', streamId]),
        episodeKey:
            Number.isInteger(item.episode) &&
            Number(item.episode) > 0 &&
            Number.isInteger(item.season ?? 1)
                ? JSON.stringify([...parts, ...coordinates, item.episode])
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
        if (seen.has(item.id) || owners.get(item.id)?.item !== item) continue;
        seen.add(item.id);
        for (const key of [scope.episodeKey, scope.streamKey]) {
            if (!key) continue;
            const matches = index.episodes.get(key) ?? [];
            matches.push(viewed);
            index.episodes.set(key, matches);
        }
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

export function scopeEpisodeViewing(
    item: Media,
    data: UserData,
    reserveKey = false
): Media {
    const provider = data.sources.find(
        (source) => source.id === item.sourceId
    )?.provider;
    const scope = episodeScope(item, provider);
    if (!scope) return item;
    const index = viewedEpisodes(data);
    const identity = resolveViewingIdentity(
        scope.parent,
        index.parents.get(scope.parentKey) ?? [],
        (first, second) => compatibleViewingIdentity(first, second, data)
    );
    const options = new Map(
        [
            ...(index.episodes.get(scope.episodeKey ?? '') ?? []),
            ...(index.episodes.get(scope.streamKey) ?? []),
        ].map((viewed) => [viewed.item.id, viewed])
    );
    const matches = identity.ambiguous
        ? []
        : Array.from(options.values()).filter(({ item: saved }) => {
              const parent = seriesForEpisode(saved);
              const savedKey = episodeViewingKey(saved, data);
              const sameStream =
                  episodeStreamId(saved, provider) === scope.streamId;
              return (
                  !!parent &&
                  identity.accepts(parent) &&
                  (provider !== 'xtream' ||
                      sameStream ||
                      confirmsXtreamFavoriteIdentity(
                          xtreamMediaFavoriteHints(parent),
                          xtreamMediaFavoriteHints(scope.parent)
                      )) &&
                  !(
                      scope.episodeKey &&
                      savedKey &&
                      scope.episodeKey !== savedKey
                  ) &&
                  !(
                      !scope.regular &&
                      Number.isInteger(item.season) &&
                      Number.isInteger(saved.season) &&
                      item.season !== saved.season
                  ) &&
                  (!(
                      item.ambiguousEpisodeCoordinates ||
                      saved.ambiguousEpisodeCoordinates
                  ) ||
                      sameStream)
              );
          });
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
    const streams = matches.filter(
        ({ item: saved }) => episodeStreamId(saved, provider) === scope.streamId
    );
    const exact =
        streams.find(({ item: saved }) => saved.id === item.id) ??
        (scope.episodeKey
            ? byIdentity(streams)
            : streams.length === 1
              ? streams[0]
              : undefined) ??
        (scope.episodeKey &&
        new Set(matches.map(({ item }) => episodeStreamId(item, provider)))
            .size === 1
            ? byIdentity(matches)
            : undefined);
    let id = exact?.item.id;
    const original = viewingRecords(data).owners.get(item.id)?.item;
    const originalParent = original && seriesForEpisode(original);
    const sameOwner = original && findEpisode(original, [item], provider);
    const sameOriginalStream =
        original && episodeStreamId(original, provider) === scope.streamId;
    const legacy =
        original &&
        !identity.ambiguous &&
        !identity.conflicting &&
        !episodeViewingKey(original, data) &&
        sameOriginalStream &&
        sameOwner;
    const ambiguous =
        identity.ambiguous ||
        (!scope.episodeKey && streams.length > 1 && !exact);
    if (
        !id &&
        (ambiguous ||
            (reserveKey && !original) ||
            (original &&
                !legacy &&
                (episodeViewingKey(original, data) !== scope.episodeKey ||
                    !sameOwner ||
                    (!scope.episodeKey && !sameOriginalStream) ||
                    !originalParent ||
                    !identity.accepts(originalParent))))
    )
        id = replacementViewingKey(
            item,
            scope.parent,
            scope.episodeKey ??
                JSON.stringify([scope.streamKey, item.season ?? 1]),
            data,
            ambiguous
        );
    return !id || id === item.id
        ? item
        : { ...item, id, viewingBaseId: item.id };
}
