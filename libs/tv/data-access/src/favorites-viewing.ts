import { favoriteReferenceKey } from '@iptvnator/shared/interfaces/favorites-sync';
import {
    seriesForEpisode,
    type Media,
    type UserData,
    type Source,
} from '@iptvnator/tv/util';
import {
    savedXtreamFavoriteHints,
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

const viewingIndexes = new WeakMap<UserData, Map<string, Media[]>>();
function matchingXtreamViewing(item: Media, data: UserData) {
    let index = viewingIndexes.get(data);
    if (!index) {
        index = new Map();
        const seen = new Set<string>();
        const records = [
            ...Object.values(data.positions),
            ...data.history,
            ...data.favorites.map((item) => ({ item, updated: 0 })),
        ].sort((a, b) => b.updated - a.updated);
        for (const { item } of records) {
            if (!['movie', 'series'].includes(item.kind) || seen.has(item.id))
                continue;
            seen.add(item.id);
            const key = xtreamFavoriteKey(item);
            const matches = index.get(key) ?? [];
            matches.push(item);
            index.set(key, matches);
        }
        viewingIndexes.set(data, index);
    }
    const hints = xtreamMediaFavoriteHints(item);
    const fields = ['tmdbId', 'releaseYear'] as const;
    const matches = (index.get(xtreamFavoriteKey(item)) ?? []).filter(
        (saved) => {
            const observed = xtreamMediaFavoriteHints(saved);
            return (
                !xtreamFavoriteIdentityConflicts(hints, observed) &&
                fields.some(
                    (field) => hints[field] && hints[field] === observed[field]
                )
            );
        }
    );
    if (
        fields.some(
            (field) =>
                new Set(
                    matches
                        .map((saved) => xtreamMediaFavoriteHints(saved)[field])
                        .filter(Boolean)
                ).size > 1
        )
    )
        return undefined;
    return matches[0]?.id;
}

/** A reused provider ID must not take the original title's resume record. */
export function scopeFavoriteViewing(item: Media, data: UserData): Media {
    if (typeof item.viewingBaseId === 'string') return item;
    if (item.kind === 'episode') return scopeEpisodeViewing(item, data);
    if (
        data.sources.find((source) => source.id === item.sourceId)?.provider !==
            'xtream' ||
        item.kind === 'live'
    )
        return item;
    const parent = item;
    const hints =
        savedXtreamFavoriteHints(parent) ?? xtreamMediaFavoriteHints(parent);
    if (!hints.tmdbId && !hints.releaseYear) return item;
    const base = item.id;
    const keys = [
        [base, hints.tmdbId ?? null, hints.releaseYear ?? null],
        [base, hints.tmdbId ?? null, null],
        [base, null, hints.releaseYear ?? null],
    ].map((parts) => JSON.stringify(parts));
    const savedKey =
        keys.find((key) => {
            const saved = data.positions[key]?.item;
            const parent =
                saved?.kind === 'episode' ? seriesForEpisode(saved) : saved;
            return (
                parent &&
                !xtreamFavoriteIdentityConflicts(
                    hints,
                    xtreamMediaFavoriteHints(parent)
                )
            );
        }) ?? matchingXtreamViewing(item, data);
    const key = savedKey ?? keys[0];
    if (key === base) return item;
    const original =
        data.positions[base]?.item ??
        data.history.find((progress) => progress.item.id === base)?.item ??
        data.favorites.find((saved) => saved.id === base);
    const originalParent =
        original?.kind === 'episode' ? seriesForEpisode(original) : original;
    if (
        !savedKey &&
        (!originalParent ||
            !xtreamFavoriteIdentityConflicts(
                hints,
                xtreamMediaFavoriteHints(originalParent)
            ))
    )
        return item;
    return {
        ...item,
        id: key,
        viewingBaseId: base,
    };
}

export function scopeViewingItems(items: Media[], data: UserData) {
    const group = (item: Media) => {
        const key = item.kind === 'episode' && episodeViewingKey(item, data);
        const parent = key && seriesForEpisode(item);
        return parent
            ? JSON.stringify([key, xtreamMediaFavoriteHints(parent)])
            : undefined;
    };
    const counts = new Map<string, number>();
    for (const item of items) {
        const key = group(item);
        if (key) counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    const visible: Media[] = [];
    const episodeIndexes = new Map<string, number>();
    for (let item of items) {
        const key = group(item);
        if (key && (counts.get(key) ?? 0) > 1)
            item = {
                ...item,
                ambiguousEpisodeCoordinates: true,
            };
        const scoped = scopeFavoriteViewing(item, data);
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
) => JSON.stringify([item.sourceId, item.kind, item.providerId]);

export function sameFavorite(
    first: Media,
    second: Media,
    provider: Source['provider'] | undefined
): boolean {
    if (first.sourceId !== second.sourceId) return false;
    if (first.kind === 'episode' || second.kind === 'episode') {
        if (first.kind !== second.kind) return false;
        const left = episodeIdentityKey(first, provider);
        const right = episodeIdentityKey(second, provider);
        if (left && right)
            return (
                left === right &&
                compatibleEpisodeParent(first, second) &&
                (!(
                    first.ambiguousEpisodeCoordinates ||
                    second.ambiguousEpisodeCoordinates
                ) ||
                    first.providerId === second.providerId)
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
                first.parentId !== second.parentId)
        )
            return false;
        return (
            (first.viewingBaseId ?? first.id) ===
            (second.viewingBaseId ?? second.id)
        );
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
