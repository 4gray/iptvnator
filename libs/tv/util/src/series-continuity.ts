import type { Media, Progress, Provider, UserData } from './index';
import { watchState } from './watch-state';
import {
    seriesForEpisode,
    sameSeriesIdentity,
    stalkerSeriesIdentity,
    stalkerSeriesIdentityKey,
    compatibleMediaIdentity,
} from './series-context';
import {
    savedXtreamFavoriteHints,
    confirmsXtreamFavoriteIdentity,
    xtreamMediaFavoriteHints,
    xtreamId,
} from './xtream-identity';

export function episodeStreamId(item: Media, provider?: Provider) {
    return provider === 'xtream'
        ? (xtreamId(item.providerId) ?? item.providerId)
        : item.providerId;
}

const parentIndexes = new WeakMap<UserData, Map<string, Media[]>>();
const parentScope = (parent: Media, data: UserData) =>
    JSON.stringify([
        parent.sourceId,
        data.sources.find((source) => source.id === parent.sourceId)
            ?.provider === 'xtream'
            ? (xtreamId(parent.providerId) ?? parent.providerId)
            : parent.providerId,
    ]);
function knownParents(data: UserData) {
    let index = parentIndexes.get(data);
    if (!index) {
        index = new Map();
        const seen = new Set<string>();
        const items = [
            ...Object.values(data.positions).map((p) => p.item),
            ...data.history.map((p) => p.item),
            ...data.favorites,
        ];
        for (const item of items) {
            const parent =
                item.kind === 'series' ? item : seriesForEpisode(item);
            if (!parent) continue;
            const key = parentScope(parent, data);
            const signature = JSON.stringify([
                key,
                stalkerSeriesIdentityKey(parent),
                xtreamMediaFavoriteHints(parent),
                parent.raw.sharedFavoriteIncarnation,
            ]);
            if (seen.has(signature)) continue;
            seen.add(signature);
            const group = index.get(key) ?? [];
            group.push(parent);
            index.set(key, group);
        }
        parentIndexes.set(data, index);
    }
    return index;
}

export function seriesListKey(
    item: Media,
    parent = seriesForEpisode(item),
    data?: UserData
) {
    const id = item.kind === 'episode' ? item.parentId : item.id;
    if (!id) return undefined;
    parent ??= item.kind === 'series' ? item : undefined;
    const reference = stalkerSeriesIdentity(parent);
    const key = reference ? stalkerSeriesIdentityKey(parent) : undefined;
    if (reference && !key) return undefined;
    if (
        !parent ||
        (!reference &&
            data?.sources.find((s) => s.id === item.sourceId)?.provider !==
                'xtream')
    )
        return id;
    const known = (
        data ? (knownParents(data).get(parentScope(parent, data)) ?? []) : []
    ).filter((saved) => !key || stalkerSeriesIdentityKey(saved) === key);
    const compatible = [
        parent,
        ...known.filter((saved) => compatibleMediaIdentity(parent, saved)),
    ];
    if (
        compatible.some((candidate, i) =>
            compatible
                .slice(i + 1)
                .some((other) => !compatibleMediaIdentity(candidate, other))
        )
    )
        return undefined;
    const providerKey = key ?? xtreamId(parent.providerId) ?? parent.providerId;
    const hints = compatible.map(xtreamMediaFavoriteHints);
    return JSON.stringify([
        item.sourceId,
        providerKey,
        {
            tmdbId: hints.find((h) => h.tmdbId)?.tmdbId,
            releaseYear: hints.find((h) => h.releaseYear)?.releaseYear,
            incarnation: compatible.find(
                (p) => p.raw.sharedFavoriteIncarnation != null
            )?.raw.sharedFavoriteIncarnation,
        },
    ]);
}

/** Sort only supplied entries; gaps in episode numbers never imply new identities. */
export function orderedEpisodes(
    parent: Media,
    episodes: Media[],
    provider?: Provider
): Media[] {
    const seen = new Set<string>();
    const all = episodes
        .filter((e) => {
            const candidate = seriesForEpisode(e);
            if (
                e.kind !== 'episode' ||
                e.sourceId !== parent.sourceId ||
                (candidate
                    ? !sameSeriesIdentity(candidate, parent, provider)
                    : e.parentId !== parent.id) ||
                seen.has(e.id)
            )
                return false;
            seen.add(e.id);
            return true;
        })
        .map((item, ordinal) => ({ item, ordinal }))
        .sort(
            (a, b) =>
                (a.item.season ?? 1) - (b.item.season ?? 1) ||
                (a.item.episode ?? 1) - (b.item.episode ?? 1) ||
                a.ordinal - b.ordinal
        )
        .map((entry) => entry.item);
    return all.some((e) => (e.season ?? 1) > 0)
        ? all.filter((e) => e.season !== 0)
        : all;
}
export interface SeriesAction {
    kind: 'start' | 'resume' | 'next' | 'caught-up';
    item: Media;
    progress?: Progress;
}
export function seriesAction(
    parent: Media,
    episodes: Media[],
    data: UserData
): SeriesAction | undefined {
    const run = orderedEpisodes(
        parent,
        episodes,
        data.sources.find((source) => source.id === parent.sourceId)?.provider
    );
    if (!run.length) return;
    const active = run
        .map((item, order) => ({
            item,
            order,
            progress: data.positions[item.id],
        }))
        .filter((e) => e.progress && !e.progress.reset)
        .sort(
            (a, b) =>
                b.progress!.updated - a.progress!.updated || b.order - a.order
        );
    const latest = active[0];
    if (!latest)
        return {
            kind: 'start',
            item: run[0],
            progress: data.positions[run[0].id],
        };
    if (watchState(latest.progress) !== 'watched')
        return { kind: 'resume', ...latest };
    const next = run
        .slice(latest.order + 1)
        .find((item) => watchState(data.positions[item.id]) !== 'watched');
    return next
        ? { kind: 'next', item: next, progress: data.positions[next.id] }
        : {
              kind: 'caught-up',
              item: run[0],
              progress: data.positions[run[0].id],
          };
}
export function nextEpisode(
    current: Media,
    episodes: Media[],
    provider?: Provider
): Media | undefined {
    if (current.kind !== 'episode' || !current.parentId) return;
    const run = orderedEpisodes(
        seriesForEpisode(current) ??
            seriesForEpisode(
                findEpisode(current, episodes, provider) ?? current
            ) ?? {
                ...current,
                id: current.parentId,
                kind: 'series',
            },
        episodes,
        provider
    );
    const found = findEpisode(current, run, provider);
    const index = found ? run.indexOf(found) : -1;
    return index < 0 ? undefined : run[index + 1];
}

export function findEpisode(
    current: Media,
    episodes: Media[],
    provider?: Provider
): Media | undefined {
    if (current.kind !== 'episode') return undefined;
    const parent = seriesForEpisode(current);
    const mode = stalkerSeriesIdentity(parent)?.mode;
    const compatible = episodes.filter((item) => {
        if (item.kind !== 'episode' || item.sourceId !== current.sourceId)
            return false;
        const candidate = seriesForEpisode(item);
        if (
            parent && candidate
                ? !sameSeriesIdentity(parent, candidate, provider)
                : current.parentId !== item.parentId
        )
            return false;
        if (mode === 'regular')
            return (
                item.providerId === current.providerId &&
                item.episode === current.episode
            );
        return (
            !(
                Number.isInteger(current.season) &&
                Number.isInteger(item.season) &&
                current.season !== item.season
            ) &&
            !(
                Number.isInteger(current.episode) &&
                Number.isInteger(item.episode) &&
                current.episode !== item.episode
            )
        );
    });
    const streamId = episodeStreamId(current, provider);
    const exact = compatible.filter(
        (item) => episodeStreamId(item, provider) === streamId
    );
    const direct = exact.filter((item) => item.id === current.id);
    if (direct.length === 1) return direct[0];
    if (exact.length === 1) return exact[0];
    if (
        mode === 'regular' ||
        mode === 'lazy' ||
        !parent ||
        current.ambiguousEpisodeCoordinates ||
        compatible.some((item) => item.ambiguousEpisodeCoordinates) ||
        (!parent.raw.sharedReference &&
            !savedXtreamFavoriteHints(parent) &&
            !compatible.some(
                (item) =>
                    item.id === current.id && item.viewingBaseId !== undefined
            )) ||
        !Number.isInteger(current.episode) ||
        Number(current.episode) <= 0 ||
        !Number.isInteger(current.season ?? 1)
    )
        return undefined;
    const coordinates = compatible.filter((item) => {
        const candidate = seriesForEpisode(item);
        return (
            item.episode === current.episode &&
            (item.season ?? 1) === (current.season ?? 1) &&
            (provider !== 'xtream' ||
                confirmsXtreamFavoriteIdentity(
                    xtreamMediaFavoriteHints(parent),
                    candidate && xtreamMediaFavoriteHints(candidate)
                ))
        );
    });
    return coordinates.length === 1 ? coordinates[0] : undefined;
}
