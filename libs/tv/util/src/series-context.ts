import type { Media, UserData } from './index';
import {
    favoriteReferenceKey,
    stalkerFavoriteReference,
    type FavoriteReference,
} from '@iptvnator/shared/interfaces/favorites-sync';
import {
    xtreamMediaFavoriteHints,
    xtreamFavoriteIdentityConflicts,
} from './xtream-identity';
import type { StalkerPortalItem } from '@iptvnator/shared/interfaces';

function parentReference(parent: Media | undefined) {
    if (!parent) return undefined;
    if (parent.raw.sharedReference)
        return parent.raw.sharedReference as FavoriteReference;
    if (
        !['vod', 'series'].includes(
            String(parent.raw.origin ?? parent.raw.favoriteContentType)
        )
    )
        return undefined;
    return stalkerFavoriteReference({
        ...parent.raw,
        id: parent.raw.id ?? parent.providerId,
        favoriteContentType:
            parent.raw.favoriteContentType ?? parent.raw.origin,
    } as StalkerPortalItem);
}

function sameParentScope(saved: Media | undefined, parent: Media) {
    const expected = saved?.raw;
    const actual = parent.raw;
    if (
        saved &&
        xtreamFavoriteIdentityConflicts(
            xtreamMediaFavoriteHints(saved),
            xtreamMediaFavoriteHints(parent)
        )
    )
        return false;
    if (
        expected?.sharedFavoriteIncarnation !== undefined &&
        actual.sharedFavoriteIncarnation !== undefined &&
        expected.sharedFavoriteIncarnation !== actual.sharedFavoriteIncarnation
    )
        return false;
    const expectedReference = parentReference(saved);
    const actualReference = parentReference(parent);
    if (!expectedReference || !actualReference) return true;
    try {
        return (
            favoriteReferenceKey(expectedReference) ===
            favoriteReferenceKey(actualReference)
        );
    } catch {
        return false;
    }
}

export const mediaTitle = (item: Media) =>
    item.kind === 'episode' ? item.seriesTitle || item.title : item.title;

export function seriesForEpisode(item: Media, parents: Media[] = []) {
    if (item.kind !== 'episode') return undefined;
    const matches = (parent?: Media) =>
        parent?.kind === 'series' &&
        parent.id === item.parentId &&
        parent.sourceId === item.sourceId &&
        sameParentScope(item.parentSeries, parent);
    return (
        (item.parentSeries?.raw.sharedReference
            ? parents.find(
                  (parent) => parent.raw.sharedReference && matches(parent)
              )
            : undefined) ??
        parents.find(matches) ??
        (matches(item.parentSeries) ? item.parentSeries : undefined)
    );
}

export function withSeriesContext(episode: Media, parent?: Media): Media {
    if (
        episode.kind !== 'episode' ||
        !parent ||
        !parent.title.trim() ||
        seriesForEpisode(episode, [parent]) !== parent
    )
        return episode;
    const saved = seriesForEpisode(episode);
    const raw = { ...parent.raw };
    if (saved?.raw.sharedReference && !raw.sharedReference)
        raw.sharedReference = saved.raw.sharedReference;
    if (
        saved?.raw.sharedFavoriteIncarnation !== undefined &&
        raw.sharedFavoriteIncarnation === undefined
    )
        raw.sharedFavoriteIncarnation = saved.raw.sharedFavoriteIncarnation;
    for (const field of ['localFavoriteHints', 'sharedFavoriteHints'])
        if (saved?.raw[field]) {
            const before = saved.raw[field] as Record<string, unknown>;
            const after = (raw[field] ?? {}) as Record<string, unknown>;
            const hints = { ...before, ...after };
            for (const key of ['tmdbId', 'releaseYear'])
                if (before[key] && !after[key]) hints[key] = before[key];
            raw[field] = hints;
        }
    delete raw.details;
    const snapshot: Media = {
        id: parent.id,
        sourceId: parent.sourceId,
        providerId: parent.providerId,
        kind: 'series',
        title: parent.title,
        year: parent.year || saved?.year,
        category: parent.category || saved?.category,
        categoryName:
            parent.categoryName ||
            (!parent.category || parent.category === saved?.category
                ? saved?.categoryName
                : undefined),
        poster: parent.poster || saved?.poster,
        backdrop: parent.backdrop || saved?.backdrop,
        description: parent.description || saved?.description,
        raw,
    };
    const context = {
        parentSeries:
            JSON.stringify(episode.parentSeries) === JSON.stringify(snapshot)
                ? episode.parentSeries
                : snapshot,
        seriesTitle: parent.title,
        seriesYear: snapshot.year || episode.seriesYear,
        poster: episode.poster || parent.poster,
        backdrop: episode.backdrop || parent.backdrop,
    };
    return Object.entries(context).every(
        ([key, value]) => episode[key as keyof Media] === value
    )
        ? episode
        : { ...episode, ...context };
}

/** Additive repair for historical episodes when their parent becomes available. */
export function recoverSeriesContext(
    data: UserData,
    parents: (Media | undefined)[]
): UserData {
    const known = new Map<string, Media[]>();
    for (const parent of parents) {
        if (parent?.kind !== 'series') continue;
        const matches = known.get(parent.id) ?? [];
        matches.push(parent);
        known.set(parent.id, matches);
    }
    let changed = false;
    const item = (value: Media) => {
        const candidates = known.get(value.parentId ?? '') ?? [];
        const next = withSeriesContext(
            value,
            seriesForEpisode(value, candidates)
        );
        if (next !== value) changed = true;
        return next;
    };
    const progress = (p: UserData['history'][number]) => {
        const next = item(p.item);
        return next === p.item ? p : { ...p, item: next };
    };
    const history = data.history.map(progress);
    const favorites = data.favorites.map(item);
    const positions = { ...data.positions };
    Object.keys(positions).forEach((key) => {
        positions[key] = progress(positions[key]);
    });
    return changed ? { ...data, history, favorites, positions } : data;
}
