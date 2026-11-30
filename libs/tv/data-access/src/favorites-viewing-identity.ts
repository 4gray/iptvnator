import { favoriteReferenceKey } from '@iptvnator/shared/interfaces/favorites-sync';
import {
    compatibleMediaIdentity,
    favoriteSourceContext,
    seriesForEpisode,
    stalkerSeriesIdentityKey,
    xtreamId,
    xtreamMediaFavoriteHints,
    type Media,
    type Provider,
    type UserData,
} from '@iptvnator/tv/util';
import { stalkerMediaReference } from './favorites-refs';

export type Viewed = { item: Media; updated: number };

export const xtreamFavoriteKey = (
    item: Pick<Media, 'sourceId' | 'kind' | 'providerId'>
) =>
    JSON.stringify([
        item.sourceId,
        item.kind,
        xtreamId(item.providerId) ?? item.providerId,
    ]);

export function favoriteEditKey(item: Media, provider?: Provider) {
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

export function hasChangedViewingSource(
    item: Media,
    data: UserData,
    start?: UserData
) {
    const expected = start?.sources.find(
        (source) => source.id === item.sourceId
    );
    if (!expected?.libraryId) return false;
    const source = data.sources.find((source) => source.id === item.sourceId);
    return (
        !source ||
        source.libraryId !== expected.libraryId ||
        source.provider !== expected.provider ||
        source.m3uItems !== expected.m3uItems ||
        data.library?.instanceId !== start?.library?.instanceId
    );
}

export function compatibleViewingIdentity(
    first: Media,
    second: Media,
    data: UserData
) {
    if (!compatibleMediaIdentity(first, second)) return false;
    const source = data.sources.find((source) => source.id === first.sourceId);
    return (
        !data.library ||
        !source?.libraryId ||
        first.raw.sharedFavoriteIncarnation != null ||
        typeof second.raw.sharedFavoriteIncarnation !== 'string' ||
        second.raw.sharedFavoriteIncarnation ===
            favoriteSourceContext(data, source.libraryId)?.sourceIncarnation
    );
}
const records = new WeakMap<
    UserData,
    { all: Viewed[]; owners: Map<string, Viewed> }
>();

export function viewingRecords(data: UserData) {
    let cached = records.get(data);
    if (!cached) {
        const all = [
            ...Object.values(data.positions),
            ...data.history,
            ...data.favorites.map((item) => ({ item, updated: 0 })),
        ];
        const owners = new Map<string, Viewed>();
        for (const record of all)
            if (!owners.has(record.item.id)) owners.set(record.item.id, record);
        cached = { all, owners };
        records.set(data, cached);
    }
    return cached;
}

export function viewingIdentitySignature(item: Media) {
    const reference = stalkerSeriesIdentityKey(item);
    return JSON.stringify([
        item.sourceId,
        reference ?? [item.kind, item.providerId],
        xtreamMediaFavoriteHints(item),
        { incarnation: item.raw.sharedFavoriteIncarnation },
    ]);
}

export function resolveViewingIdentity(
    current: Media,
    known: Media[],
    matches: (first: Media, second: Media) => boolean = compatibleMediaIdentity
) {
    const compatible = known.filter((item) => matches(current, item));
    const conflicting = known.filter((item) => !matches(current, item));
    return {
        ambiguous: compatible.some((item, index) =>
            compatible.slice(index + 1).some((other) => !matches(item, other))
        ),
        conflicting: conflicting.length > 0,
        accepts: (item: Media) =>
            matches(current, item) &&
            conflicting.every((other) => !matches(item, other)),
    };
}

/** An occupied key can be reused only by the same complete observed identity. */
export function replacementViewingKey(
    item: Media,
    context: Media,
    scope: string,
    data: UserData,
    unresolved: boolean
) {
    const signature = viewingIdentitySignature(context);
    const base = JSON.stringify([item.id, scope, signature, unresolved]);
    const { owners } = viewingRecords(data);
    for (let variant = 0; ; variant++) {
        const key = variant ? JSON.stringify([base, variant]) : base;
        const owner = owners.get(key)?.item;
        if (!owner) return key;
        const parent =
            owner.kind === 'episode' ? seriesForEpisode(owner) : owner;
        if (
            owner.kind === item.kind &&
            parent &&
            viewingIdentitySignature(parent) === signature
        )
            return key;
    }
}
export function favoriteIncarnation(item: Media) {
    return (
        item.raw.sharedFavoriteIncarnation ??
        item.raw.sharedFavoriteEditIncarnation
    );
}

export function archiveFavoriteScope(item: Media, linked: boolean): Media {
    const { sharedFavoriteIncarnation, sharedFavoriteEditIncarnation, ...raw } =
        item.raw;
    const incarnation =
        sharedFavoriteIncarnation ?? sharedFavoriteEditIncarnation;
    if (typeof incarnation === 'string')
        return {
            ...item,
            raw: {
                ...raw,
                [linked
                    ? 'sharedFavoriteIncarnation'
                    : 'sharedFavoriteEditIncarnation']: incarnation,
                localFavoriteArchive: true,
            },
        };
    return sharedFavoriteIncarnation === undefined &&
        sharedFavoriteEditIncarnation === undefined
        ? item
        : { ...item, raw };
}

export function matchesFavoriteIncarnation(item: Media, expected: unknown) {
    const actual = favoriteIncarnation(item);
    return (
        typeof actual !== 'string' ||
        typeof expected !== 'string' ||
        actual === expected
    );
}
