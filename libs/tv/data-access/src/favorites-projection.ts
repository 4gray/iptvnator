import { favoriteSourceContext } from '@iptvnator/tv/util';
import {
    favoriteAddressKey,
    favoriteReferenceKey,
    parseFavoriteAddress,
    type FavoriteList,
} from '@iptvnator/shared/interfaces/favorites-sync';
import {
    FavoriteM3uCatalogs,
    resolveFavoriteMedia,
    resolveM3uFavoriteMedia,
    stalkerMediaReference,
    xtreamFavoriteIdentityConflicts,
    xtreamMediaFavoriteHints,
} from './favorites-refs';
import {
    compatibleMediaIdentity,
    type Media,
    type SharedFavoriteEntry,
    type Source,
    type UserData,
} from '@iptvnator/tv/util';
import {
    favoriteIncarnation,
    matchesFavoriteIncarnation,
    viewingRecords,
} from './favorites-viewing-identity';
import type { ProviderTransport } from './transport';
import {
    scopeFavoriteViewing,
    scopeViewingItems,
    xtreamFavoriteKey,
    matchingFavorites,
} from './favorites-viewing';

/**
 * Async phase of a refresh: resolves a TV item for every member entry that a
 * sync merge may create or update. Runs outside the persistence update.
 */
export async function resolveFavoriteEntries(
    source: Source,
    entries: FavoriteList['entries'],
    transport?: ProviderTransport,
    signal = new AbortController().signal,
    catalogs = new FavoriteM3uCatalogs(),
    refresh = false
): Promise<Map<string, Media>> {
    const media = new Map<string, Media>();
    const member = entries.find(({ state }) => state.member);
    const m3uIndex =
        source.provider === 'm3u' && member
            ? await catalogs.index(
                  source,
                  transport,
                  signal,
                  refresh,
                  member.address
              )
            : undefined;
    for (const entry of entries) {
        try {
            const address = parseFavoriteAddress(entry.address);
            const item =
                resolveFavoriteMedia(source, address, entry.state.snapshot) ??
                (m3uIndex && entry.state.member
                    ? resolveM3uFavoriteMedia(source, address, m3uIndex)
                    : null);
            if (item) media.set(favoriteAddressKey(address), item);
        } catch {
            /* Rows outside the contract are rejected by the merge. */
        }
    }
    return media;
}

export function favoriteMedia(entry: SharedFavoriteEntry): Media | undefined {
    if (entry.record.conflict || entry.record.pending.length)
        return entry.editMedia === undefined
            ? entry.media
            : (entry.editMedia ?? undefined);
    return entry.media;
}

function sharedPlaybackMedia(media: Media, entry: SharedFavoriteEntry): Media {
    const content = entry.address.content;
    const raw = {
        ...media.raw,
        sharedFavoriteIncarnation: entry.address.sourceIncarnation,
        sharedFavoriteEditIncarnation: undefined,
    };
    if (content.provider === 'stalker')
        return {
            ...media,
            raw: {
                ...raw,
                sharedReference: content,
            },
        };
    if (content.provider === 'xtream') {
        const { viewingBaseId, ...unscoped } = media;
        const { tmdbId, releaseYear } = entry.record.state.snapshot ?? {};
        const saved = xtreamMediaFavoriteHints(media);
        return {
            ...unscoped,
            id: viewingBaseId ?? media.id,
            raw: {
                ...raw,
                localFavoriteHints: undefined,
                sharedFavoriteHints: {
                    tmdbId: tmdbId ?? saved.tmdbId,
                    releaseYear: releaseYear ?? saved.releaseYear,
                },
            },
        };
    }
    return { ...media, raw };
}

export function scopeFavoriteSelection(item: Media, data: UserData): Media {
    const marker =
        item.viewingBaseId === undefined
            ? 'sharedFavoriteIncarnation'
            : 'sharedFavoriteEditIncarnation';
    if (item.kind !== 'episode' && item.raw[marker] === undefined) {
        const source = data.sources.find(
            (source) => source.id === item.sourceId
        );
        if (source?.libraryId)
            item = {
                ...item,
                raw: {
                    ...item.raw,
                    [marker]:
                        item.raw.sharedFavoriteIncarnation !== undefined
                            ? item.raw.sharedFavoriteIncarnation
                            : (favoriteSourceContext(data, source.libraryId)
                                  ?.sourceIncarnation ?? null),
                },
            };
    }
    return scopeFavoriteViewing(item, data);
}

export function activeFavoriteEntries(data: UserData) {
    if (data.favoritesMode !== 'shared' || !data.library) return [];
    const sources = new Map(
        data.sources.map((source) => [source.libraryId, source])
    );
    return Object.entries(data.sharedFavorites).filter(([, entry]) => {
        const { address } = entry;
        const media = favoriteMedia(entry);
        const source = sources.get(address.sourceId);
        const context = favoriteSourceContext(data, address.sourceId);
        return (
            address.instanceId === data.library?.instanceId &&
            address.sourceIncarnation === context?.sourceIncarnation &&
            source?.provider === address.content.provider &&
            (!media || media.sourceId === source.id)
        );
    });
}

export function sharedFavoriteMedia(data: UserData): Media[] {
    const result: Media[] = [];
    for (const [, entry] of activeFavoriteEntries(data)) {
        const media = favoriteMedia(entry);
        if (
            media &&
            entry.record.state.member &&
            !entry.record.state.snapshot?.identityConflict
        )
            result.push(sharedPlaybackMedia(media, entry));
    }
    return result;
}

export function isSharedFavorite(data: UserData, item: Media): boolean {
    return isFavoriteIn(sharedFavoriteMedia(data), item, data.sources);
}

export function isFavoriteIn(
    items: Media[],
    item: Media,
    sources: Source[]
): boolean {
    const provider = sources.find(
        (source) => source.id === item.sourceId
    )?.provider;
    return matchingFavorites(items, item, provider).length > 0;
}

export function favoriteDisplayKey(
    item: Media,
    provider: Source['provider'] | undefined
): string {
    const incarnation = favoriteIncarnation(item);
    if (provider === 'xtream' && item.kind !== 'episode') {
        if (typeof incarnation === 'string')
            return JSON.stringify([xtreamFavoriteKey(item), incarnation]);
        const { tmdbId, releaseYear } = xtreamMediaFavoriteHints(item);
        return JSON.stringify([xtreamFavoriteKey(item), tmdbId, releaseYear]);
    }
    const reference =
        provider === 'stalker' &&
        item.kind !== 'episode' &&
        stalkerMediaReference(item);
    const key = reference
        ? JSON.stringify([item.sourceId, favoriteReferenceKey(reference)])
        : item.id;
    return typeof incarnation === 'string'
        ? JSON.stringify([key, incarnation])
        : key;
}

/** Shared state takes precedence for items it knows; local copies remain intact. */
export function favoriteItems(data: UserData): Media[] {
    const sources = new Map(data.sources.map((source) => [source.id, source]));
    const localItems = data.favorites.map((item) => {
        const source = sources.get(item.sourceId);
        if (
            source?.provider === 'xtream' &&
            (item.kind === 'movie' || item.kind === 'series')
        ) {
            const owner = viewingRecords(data).owners.get(item.id)?.item;
            item =
                owner &&
                xtreamFavoriteKey(owner) === xtreamFavoriteKey(item) &&
                compatibleMediaIdentity(item, owner)
                    ? { ...item, viewingBaseId: item.viewingBaseId ?? item.id }
                    : scopeFavoriteViewing(item, data);
        }
        const verified =
            source?.libraryId && favoriteSourceContext(data, source.libraryId);
        const incarnation = favoriteIncarnation(item);
        if (
            verified &&
            typeof incarnation === 'string' &&
            item.raw.sharedFavoriteIncarnation === undefined
        )
            item = {
                ...item,
                raw: { ...item.raw, sharedFavoriteIncarnation: incarnation },
            };
        else if (
            !verified &&
            (item.raw.sharedFavoriteIncarnation !== undefined ||
                item.raw.sharedFavoriteEditIncarnation !== undefined)
        ) {
            const {
                sharedFavoriteIncarnation: _incarnation,
                sharedFavoriteEditIncarnation: _editIncarnation,
                ...raw
            } = item.raw;
            item = { ...item, raw };
        }
        if (
            source?.provider === 'xtream' &&
            (item.kind === 'movie' || item.kind === 'series')
        ) {
            const hints = xtreamMediaFavoriteHints(item);
            if (hints.tmdbId || hints.releaseYear)
                item = {
                    ...item,
                    raw: {
                        ...item.raw,
                        localFavoriteHints: hints,
                        ...(item.kind === 'movie' &&
                        item.raw.localFavoriteDetails === undefined
                            ? { localFavoriteDetails: item.raw.details ?? null }
                            : {}),
                    },
                };
        }
        return item;
    });
    if (data.favoritesMode !== 'shared')
        return scopeViewingItems(localItems, data);
    const visible = new Map<string, Media>();
    const localM3u = new Map<string, Media[]>();
    const localXtream = new Map<string, Media[]>();
    for (const item of localItems) {
        const source = sources.get(item.sourceId);
        visible.set(favoriteDisplayKey(item, source?.provider), item);
        if (source?.provider === 'm3u' || source?.provider === 'xtream') {
            const m3u = source.provider === 'm3u';
            const index = m3u ? localM3u : localXtream;
            const key = m3u
                ? JSON.stringify([item.sourceId, item.providerId])
                : xtreamFavoriteKey(item);
            const matches = index.get(key) ?? [];
            matches.push(item);
            index.set(key, matches);
        }
    }
    for (const [, entry] of activeFavoriteEntries(data)) {
        const { address, record } = entry;
        const selected = favoriteMedia(entry);
        const unavailable =
            address.content.provider === 'm3u' && entry.m3uMissing;
        const playable = unavailable ? undefined : selected;
        const media =
            selected ?? (unavailable ? entry.archiveMedia : undefined);
        if (
            address.content.provider === 'xtream' &&
            record.state.snapshot?.identityConflict
        ) {
            const source = data.sources.find(
                (candidate) => candidate.libraryId === address.sourceId
            );
            if (source) {
                const key = xtreamFavoriteKey({
                    sourceId: source.id,
                    kind: address.content.kind,
                    providerId: address.content.id,
                });
                for (const local of localXtream.get(key) ?? []) {
                    if (
                        matchesFavoriteIncarnation(
                            local,
                            address.sourceIncarnation
                        ) &&
                        !xtreamFavoriteIdentityConflicts(
                            xtreamMediaFavoriteHints(local),
                            record.state.snapshot
                        )
                    )
                        visible.delete(favoriteDisplayKey(local, 'xtream'));
                }
            }
            continue;
        }
        if (!media) continue;
        const scoped = sharedPlaybackMedia(media, entry);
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
            for (const item of matches ?? [])
                if (matchesFavoriteIncarnation(item, address.sourceIncarnation))
                    visible.delete(favoriteDisplayKey(item, 'm3u'));
            if (record.state.member && playable)
                visible.set(favoriteDisplayKey(scoped, 'm3u'), scoped);
            continue;
        }
        const provider = address.content.provider;
        const key = favoriteDisplayKey(scoped, provider);
        const candidates =
            provider === 'xtream'
                ? (localXtream.get(xtreamFavoriteKey(media)) ?? [])
                : [
                      visible.get(key),
                      visible.get(favoriteDisplayKey(media, provider)),
                  ];
        const matches = matchingFavorites(
            candidates.filter(
                (local): local is Media =>
                    !!local &&
                    matchesFavoriteIncarnation(local, address.sourceIncarnation)
            ),
            media,
            provider
        );
        if (record.state.member) {
            const local =
                matches.find(
                    (candidate) =>
                        favoriteDisplayKey(candidate, provider) === key
                ) ?? matches[0];
            const projected = local
                ? sharedPlaybackMedia(local, entry)
                : scoped;
            const projectedKey = favoriteDisplayKey(projected, provider);
            for (const match of matches) {
                const previousKey = favoriteDisplayKey(match, provider);
                visible.delete(previousKey);
            }
            visible.set(projectedKey, projected);
        } else if (record.base.revision || record.pending.length) {
            for (const match of matches)
                visible.delete(favoriteDisplayKey(match, provider));
        }
    }
    return scopeViewingItems([...visible.values()], data);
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
    const uploadCandidates = data.favorites.filter(
        (item) =>
            item.kind !== 'episode' &&
            data.sources.some(
                (source) => source.id === item.sourceId && source.libraryId
            )
    ).length;
    return { members, pending, conflicts, uploadCandidates };
}

export {
    sameFavorite,
    matchingFavorites,
    editLocalFavorite,
    favoriteEditKey,
} from './favorites-viewing';
