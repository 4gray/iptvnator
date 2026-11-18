import { favoriteReferenceKey } from '@iptvnator/shared/interfaces/favorites-sync';
import {
    seriesForEpisode,
    findEpisode,
    stalkerSeriesIdentity,
    xtreamMediaFavoriteHints,
    xtreamFavoriteIdentityConflicts,
    type Media,
    type UserData,
    type Provider,
} from '@iptvnator/tv/util';

type Viewed = { item: Media; updated: number };
const indexes = new WeakMap<UserData, Map<string, Viewed[]>>();

export function episodeIdentityKey(
    item: Media,
    provider: Provider | undefined
) {
    const parent = seriesForEpisode(item);
    if (
        !parent ||
        !['stalker', 'xtream'].includes(provider ?? '') ||
        !Number.isInteger(item.episode) ||
        Number(item.episode) <= 0 ||
        !Number.isInteger(item.season ?? 1)
    )
        return undefined;
    const reference =
        provider === 'stalker' ? stalkerSeriesIdentity(parent) : undefined;
    if (provider === 'stalker' && !reference) return undefined;
    return JSON.stringify([
        item.sourceId,
        provider,
        reference ? favoriteReferenceKey(reference) : parent.providerId,
        item.season ?? 1,
        item.episode,
    ]);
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
    const index = new Map<string, Viewed[]>();
    const seen = new Set<string>();
    for (const viewed of [
        ...Object.values(data.positions),
        ...data.history,
        ...data.favorites.map((item) => ({ item, updated: 0 })),
    ]) {
        const { item } = viewed;
        if (item.kind !== 'episode' || seen.has(item.id)) continue;
        seen.add(item.id);
        const key = episodeViewingKey(item, data);
        if (!key) continue;
        const matches = index.get(key) ?? [];
        matches.push(viewed);
        index.set(key, matches);
    }
    for (const matches of index.values())
        matches.sort((a, b) => b.updated - a.updated);
    indexes.set(data, index);
    return index;
}

export function compatibleEpisodeParent(first: Media, second: Media) {
    const left = seriesForEpisode(first);
    const right = seriesForEpisode(second);
    if (!left || !right) return false;
    const before = left.raw.sharedFavoriteIncarnation;
    const after = right.raw.sharedFavoriteIncarnation;
    return (
        !(before !== undefined && after !== undefined && before !== after) &&
        !xtreamFavoriteIdentityConflicts(
            xtreamMediaFavoriteHints(left),
            xtreamMediaFavoriteHints(right)
        )
    );
}

export function scopeEpisodeViewing(item: Media, data: UserData): Media {
    const key = episodeViewingKey(item, data);
    if (!key) return item;
    const matches = (viewedEpisodes(data).get(key) ?? []).filter(
        ({ item: saved }) =>
            compatibleEpisodeParent(item, saved) &&
            (!item.ambiguousEpisodeCoordinates ||
                saved.providerId === item.providerId)
    );
    const hints = xtreamMediaFavoriteHints(seriesForEpisode(item)!);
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
    const original =
        data.positions[item.id]?.item ??
        data.history.find((progress) => progress.item.id === item.id)?.item ??
        data.favorites.find((saved) => saved.id === item.id);
    const legacy =
        original &&
        !episodeViewingKey(original, data) &&
        original.providerId === item.providerId &&
        findEpisode(original, [item]);
    if (
        !id &&
        original &&
        !legacy &&
        (episodeViewingKey(original, data) !== key ||
            !compatibleEpisodeParent(item, original))
    )
        id = JSON.stringify([
            item.id,
            key,
            hints.tmdbId ?? null,
            hints.releaseYear ?? null,
        ]);
    if (!id || id === item.id) return item;
    return {
        ...item,
        id,
        viewingBaseId: item.id,
    };
}
