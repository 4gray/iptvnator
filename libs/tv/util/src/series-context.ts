import type { Media, UserData, Provider } from './index';
import {
    favoriteReferenceKey,
    stalkerFavoriteReference,
    type FavoriteReference,
} from '@iptvnator/shared/interfaces/favorites-sync';
import {
    xtreamMediaFavoriteHints,
    xtreamFavoriteIdentityConflicts,
    xtreamId,
} from './xtream-identity';
import type { StalkerPortalItem } from '@iptvnator/shared/interfaces';
import { findEpisode } from './series-continuity';

export function stalkerSeriesIdentity(parent: Media | undefined) {
    if (!parent || parent.kind !== 'series') return undefined;
    const shared = parent.raw.sharedReference as FavoriteReference | undefined;
    const type = parent.raw.favoriteContentType ?? parent.raw.origin;
    if (
        shared?.provider !== 'stalker' &&
        !['vod', 'series'].includes(String(type))
    )
        return undefined;
    const row = stalkerFavoriteReference({
        ...parent.raw,
        favoriteContentType:
            type ??
            (shared?.provider === 'stalker' && shared.mode === 'regular'
                ? 'series'
                : 'vod'),
    } as StalkerPortalItem);
    if (shared?.provider === 'stalker' && shared.kind === 'series')
        return { ...shared, id: row?.id ?? parent.providerId };
    return row?.kind === 'series' ? row : undefined;
}
export function stalkerSeriesIdentityKey(parent: Media | undefined) {
    const reference = stalkerSeriesIdentity(parent);
    if (!reference) return undefined;
    try {
        return favoriteReferenceKey(reference);
    } catch {
        if (parent?.raw.sharedReference) return undefined;
        // Local portal IDs need not satisfy the shared wire format.
        return JSON.stringify([
            reference.provider,
            reference.kind,
            reference.mode,
            reference.id,
        ]);
    }
}
function parentReference(parent: Media | undefined) {
    return (
        stalkerSeriesIdentity(parent) ??
        (parent?.raw.sharedReference as FavoriteReference | undefined)
    );
}

export function compatibleMediaIdentity(
    saved: Media | undefined,
    parent: Media
) {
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
        expected?.sharedFavoriteIncarnation != null &&
        actual.sharedFavoriteIncarnation != null &&
        expected.sharedFavoriteIncarnation !== actual.sharedFavoriteIncarnation
    )
        return false;
    const expectedReference = parentReference(saved);
    const actualReference = parentReference(parent);
    if (!expectedReference || !actualReference) return true;
    try {
        return (
            (stalkerSeriesIdentityKey(saved) ??
                favoriteReferenceKey(expectedReference)) ===
            (stalkerSeriesIdentityKey(parent) ??
                favoriteReferenceKey(actualReference))
        );
    } catch {
        return false;
    }
}

export const mediaTitle = (item: Media) =>
    item.kind === 'episode' ? item.seriesTitle || item.title : item.title;

export function preserveViewingIdentity(
    item: Media,
    previous?: Media,
    provider?: Provider
): Media {
    let parent = seriesForEpisode(item);
    const owner = parent ?? item;
    const archivedIncarnation =
        owner.raw.localFavoriteArchive === true
            ? owner.raw.sharedFavoriteEditIncarnation
            : undefined;
    if (
        typeof archivedIncarnation === 'string' &&
        owner.raw.sharedFavoriteIncarnation == null
    ) {
        const scoped = {
            ...owner,
            raw: {
                ...owner.raw,
                sharedFavoriteIncarnation: archivedIncarnation,
            },
        };
        if (parent) {
            parent = scoped;
            item = withSeriesContext(item, parent);
        } else item = scoped;
    }
    const previousMatches =
        item.viewingBaseId !== undefined ||
        (previous?.kind === item.kind &&
            previous.sourceId === item.sourceId &&
            previous.providerId === item.providerId &&
            compatibleMediaIdentity(previous, item));
    const incarnation = previousMatches
        ? previous?.raw.sharedFavoriteIncarnation
        : undefined;
    if (item.raw.sharedFavoriteIncarnation == null && incarnation !== undefined)
        item = {
            ...item,
            raw: { ...item.raw, sharedFavoriteIncarnation: incarnation },
        };
    if (
        (provider === 'xtream' || provider === 'stalker') &&
        previous &&
        parent
    ) {
        const saved = seriesForEpisode(previous);
        if (
            sameSeriesIdentity(parent, saved, provider) &&
            findEpisode(previous, [item], provider)
        )
            return withSeriesContext(item, preserveParent(parent, saved));
    }
    if (
        provider !== 'xtream' ||
        item.kind !== 'movie' ||
        previous?.kind !== item.kind ||
        previous.sourceId !== item.sourceId ||
        previous.providerId !== item.providerId ||
        !compatibleMediaIdentity(previous, item)
    )
        return item;
    const before = xtreamMediaFavoriteHints(previous);
    const after = xtreamMediaFavoriteHints(item);
    const raw = { ...item.raw };
    if (before.tmdbId && !after.tmdbId) raw.tmdb_id = before.tmdbId;
    if (before.releaseYear && !after.releaseYear) raw.year = before.releaseYear;
    return raw.tmdb_id !== item.raw.tmdb_id ||
        raw.year !== item.raw.year ||
        raw.sharedFavoriteIncarnation !== item.raw.sharedFavoriteIncarnation
        ? { ...item, raw }
        : item;
}

export function sameSeriesIdentity(
    first: Media | undefined,
    second: Media | undefined,
    provider?: Provider
) {
    if (
        !first ||
        !second ||
        first.kind !== 'series' ||
        second.kind !== 'series' ||
        first.sourceId !== second.sourceId ||
        !compatibleMediaIdentity(first, second)
    )
        return false;
    if (provider === 'xtream')
        return (
            (xtreamId(first.providerId) ?? first.providerId) ===
            (xtreamId(second.providerId) ?? second.providerId)
        );
    const left = parentReference(first);
    const right = parentReference(second);
    return left || right
        ? !!left && !!right
        : first.providerId === second.providerId;
}
function matchesParent(item: Media, parent?: Media) {
    return (
        parent?.kind === 'series' &&
        parent.id === item.parentId &&
        parent.sourceId === item.sourceId &&
        compatibleMediaIdentity(item.parentSeries, parent)
    );
}
function preserveParent(parent: Media, saved?: Media) {
    let result = parent;
    const write = (field: string, value: unknown) => {
        if (result === parent) result = { ...parent, raw: { ...parent.raw } };
        result.raw[field] = value;
    };
    if (saved?.raw.sharedReference && !parent.raw.sharedReference)
        write('sharedReference', saved.raw.sharedReference);
    if (
        saved?.raw.sharedFavoriteIncarnation !== undefined &&
        parent.raw.sharedFavoriteIncarnation == null
    )
        write('sharedFavoriteIncarnation', saved.raw.sharedFavoriteIncarnation);
    if (saved) {
        const before = xtreamMediaFavoriteHints(saved);
        const after = xtreamMediaFavoriteHints(parent);
        if (before.tmdbId && !after.tmdbId) write('tmdb_id', before.tmdbId);
        if (before.releaseYear && !after.releaseYear)
            write('year', before.releaseYear);
    }
    for (const field of ['localFavoriteHints', 'sharedFavoriteHints']) {
        const before = saved?.raw[field] as Record<string, unknown> | undefined;
        const after = parent.raw[field] as Record<string, unknown> | undefined;
        if (!before) continue;
        if (!after) {
            write(field, before);
            continue;
        }
        const hints = { ...before, ...after };
        let changed = false;
        for (const key of ['tmdbId', 'releaseYear'])
            if (before[key] && !after[key]) {
                hints[key] = before[key];
                changed = true;
            }
        if (changed) write(field, hints);
    }
    return result;
}
export function seriesForEpisode(item: Media, parents: Media[] = []) {
    if (item.kind !== 'episode') return undefined;
    const matches = (parent?: Media) => matchesParent(item, parent);
    const candidate =
        (item.parentSeries?.raw.sharedReference
            ? parents.find(
                  (parent) => parent.raw.sharedReference && matches(parent)
              )
            : undefined) ??
        parents.find(matches) ??
        (matches(item.parentSeries) ? item.parentSeries : undefined);
    return candidate ? preserveParent(candidate, item.parentSeries) : undefined;
}

/** Repair must not opt an existing local episode into shared playback. */
export function withSeriesContext(
    episode: Media,
    parent?: Media,
    repair = false
): Media {
    if (
        episode.kind !== 'episode' ||
        !parent ||
        !matchesParent(episode, parent)
    )
        return episode;
    const saved = seriesForEpisode(episode);
    const title = parent.title.trim()
        ? parent.title
        : saved?.title || episode.seriesTitle || '';
    const preserved = preserveParent(parent, saved);
    const raw = { ...preserved.raw };
    const hints = xtreamMediaFavoriteHints(preserved);
    if (hints.tmdbId) raw.tmdb_id = hints.tmdbId;
    if (hints.releaseYear) raw.year = hints.releaseYear;
    if (repair)
        for (const field of [
            'sharedReference',
            'sharedFavoriteHints',
            'localFavoriteHints',
        ])
            if (!saved?.raw[field]) delete raw[field];
    delete raw.details;
    const snapshot: Media = {
        id: parent.id,
        sourceId: parent.sourceId,
        providerId: parent.providerId,
        kind: 'series',
        title,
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
        seriesTitle: title || episode.seriesTitle,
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
        const candidates = (known.get(value.parentId ?? '') ?? []).filter(
            (parent) => matchesParent(value, parent)
        );
        let observed = value.parentSeries;
        for (const parent of candidates) {
            if (!compatibleMediaIdentity(observed, parent)) return value;
            observed = preserveParent(parent, observed);
        }
        const next = withSeriesContext(
            value,
            seriesForEpisode(value, candidates),
            true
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
