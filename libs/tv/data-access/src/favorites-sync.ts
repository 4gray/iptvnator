import {
    favoriteSourceContext,
    confirmsXtreamFavoriteIdentity,
} from '@iptvnator/tv/util';
import { createRandomId } from '@iptvnator/shared/interfaces';
import {
    assertFavoriteState,
    emptyFavoriteState,
    favoriteAddressKey,
    parseFavoriteAddress,
    parseFavoriteOperation,
    type FavoriteAddress,
    type FavoriteList,
    type FavoriteResult,
    type FavoriteSnapshot,
    type FavoriteSourceContext,
} from '@iptvnator/shared/interfaces/favorites-sync';
import type {
    Media,
    SharedFavoriteEntry,
    Source,
    UserData,
} from '@iptvnator/tv/util';
import {
    favoriteSnapshotWithoutUrls,
    favoriteEditSnapshot,
    isEmbeddedStalkerFavorite,
    resolveFavoriteMedia,
    xtreamFavoriteIdentityConflicts,
} from './favorites-refs';
import {
    activeFavoriteEntries,
    favoriteMedia,
    matchingFavorites,
} from './favorites-projection';
import { FavoritesError } from './favorites-error';
import {
    latestFavoriteBase,
    discardFavoriteIntents,
    projectPending,
    retireFavoriteContexts,
    mergeFavoriteProjection,
} from './favorites-archive';

/** Queues an optimistic member edit. Returns the pending intent for delivery. */
export function queueFavorite(
    data: UserData,
    source: Source,
    item: Media | FavoriteSnapshot | undefined,
    member: boolean,
    context: FavoriteSourceContext,
    content: FavoriteAddress['content'],
    consent: string,
    deviceId: string,
    {
        importing = false,
        replaceConflictingIdentity = false,
        sharedDraft,
    }: {
        importing?: boolean;
        replaceConflictingIdentity?: boolean;
        /** Caller-owned copy used to assemble an atomic batch. */
        sharedDraft?: UserData['sharedFavorites'];
    } = {}
): { data: UserData; entry: SharedFavoriteEntry } {
    if (!data.library)
        throw new FavoritesError('The server library is not connected.');
    if (data.library.favoritesAccessRefused)
        throw new FavoritesError('The library refused access.');
    if (
        source.libraryId !== context.sourceId ||
        source.provider !== content.provider
    )
        throw new FavoritesError('Shared favorite source mismatch.');
    const address: FavoriteAddress = {
        instanceId: data.library.instanceId,
        scope: 'shared',
        sourceId: context.sourceId,
        sourceIncarnation: context.sourceIncarnation,
        content,
    };
    const key = favoriteAddressKey(address);
    const current = data.sharedFavorites[key];
    if (current?.record.conflict)
        throw new FavoritesError(
            'Resolve the favorite conflict in Library & sync.',
            'identity_conflict'
        );
    const base = current ? latestFavoriteBase(current) : emptyFavoriteState();
    const pending = (current?.record.pending ?? []).filter(
        (intent) => intent.consentGeneration === consent
    );
    const state = projectPending(base, pending);
    const preceding = pending[pending.length - 1];
    const selected = item && 'sourceId' in item ? item : undefined;
    const existing =
        state.member && !replaceConflictingIdentity
            ? state.snapshot
            : undefined;
    let snapshot =
        (!member && (replaceConflictingIdentity || !item)
            ? state.snapshot
            : undefined) ?? favoriteEditSnapshot(item, content, existing);
    if (
        member &&
        isEmbeddedStalkerFavorite(content) &&
        !snapshot?.episodes?.some((episode) => episode > 0)
    )
        throw new FavoritesError('This series has no shareable episode list.');
    if (
        content.provider === 'xtream' &&
        !replaceConflictingIdentity &&
        ((member && base.member && base.snapshot?.identityConflict) ||
            (state.member &&
                xtreamFavoriteIdentityConflicts(state.snapshot, snapshot)))
    )
        throw new FavoritesError(
            'Remove the unavailable favorite before saving its replacement.',
            'identity_conflict'
        );
    if (
        content.provider === 'xtream' &&
        state.member &&
        !replaceConflictingIdentity
    ) {
        if (
            !member &&
            !confirmsXtreamFavoriteIdentity(state.snapshot, snapshot)
        )
            throw new FavoritesError(
                'The favorite identity could not be confirmed. Open its details and retry.',
                'identity_conflict'
            );
        const saved = resolveFavoriteMedia(source, address, state.snapshot);
        const candidate =
            selected ?? resolveFavoriteMedia(source, address, snapshot);
        if (
            saved &&
            candidate &&
            !matchingFavorites(
                [...data.favorites, saved],
                candidate,
                'xtream'
            ).includes(saved)
        )
            throw new FavoritesError(
                'The favorite identity is ambiguous. Open its details and retry.',
                'identity_conflict'
            );
        if (state.snapshot || snapshot)
            snapshot = favoriteSnapshotWithoutUrls({
                ...state.snapshot,
                ...snapshot,
                tmdbId: snapshot?.tmdbId ?? state.snapshot?.tmdbId,
                releaseYear:
                    snapshot?.releaseYear ?? state.snapshot?.releaseYear,
            });
    }
    const operation = parseFavoriteOperation({
        operationId: createRandomId(),
        deviceId,
        expectedRevision: preceding
            ? preceding.operation.expectedRevision + 1
            : base.revision,
        member,
        snapshot,
    });
    const entry: SharedFavoriteEntry = {
        ...current,
        ...(content.provider === 'm3u' && member && !importing && selected
            ? { m3uMissing: false }
            : {}),
        address,
        record: {
            ...current?.record,
            base,
            state: {
                revision: state.revision + 1,
                member,
                ...(operation.snapshot ? { snapshot: operation.snapshot } : {}),
            },
            pending: [
                ...pending,
                {
                    address,
                    consentGeneration: consent,
                    operation,
                    ...(content.provider === 'xtream' && selected
                        ? { media: selected }
                        : {}),
                },
            ],
            conflict: undefined,
            local: undefined,
            localOnly: false,
        },
        editMedia: selected ?? (current && favoriteMedia(current)) ?? null,
        importOperations: importing
            ? [...(current?.importOperations ?? []), operation.operationId]
            : current?.importOperations,
    };
    const sharedFavorites = sharedDraft ?? { ...data.sharedFavorites };
    if (member && !state.member) delete sharedFavorites[key];
    sharedFavorites[key] = entry;
    return {
        data: {
            ...data,
            sharedFavorites,
        },
        entry,
    };
}

/** Deliverable head intents for the current consent generation. */
export function pendingFavorites(data: UserData): {
    key: string;
    entry: SharedFavoriteEntry;
}[] {
    return activeFavoriteEntries(data)
        .filter(
            ([, entry]) =>
                !entry.record.conflict &&
                entry.record.pending[0]?.consentGeneration ===
                    data.favoritesConsent
        )
        .map(([key, entry]) => ({ key, entry }));
}

/** Commits one receipt and pauses divergent edits for an explicit choice. */
export function commitFavoriteResult(
    data: UserData,
    key: string,
    operationId: string,
    result: FavoriteResult
): UserData {
    const entry = data.sharedFavorites[key];
    const head = entry?.record.pending[0];
    if (
        !entry ||
        head?.operation.operationId !== operationId ||
        head.consentGeneration !== data.favoritesConsent
    )
        return data;
    const base =
        result.state.revision >= latestFavoriteBase(entry).revision
            ? result.state
            : latestFavoriteBase(entry);
    const last = entry.record.pending[entry.record.pending.length - 1];
    const differentIdentity =
        entry.address.content.provider === 'xtream' &&
        base.member &&
        last.operation.member &&
        xtreamFavoriteIdentityConflicts(
            last.operation.snapshot ?? entry.record.state.snapshot,
            base.snapshot
        );
    const conflict =
        result.status === 'conflict' &&
        !entry.importOperations?.includes(last.operation.operationId) &&
        (last.operation.member !== base.member || differentIdentity);
    const pending =
        result.status === 'applied'
            ? entry.record.pending.slice(1)
            : conflict && entry.address.content.provider === 'xtream'
              ? entry.record.pending
              : [];
    const state = conflict ? entry.record.state : projectPending(base, pending);
    const source = data.sources.find(
        (source) => source.libraryId === entry.address.sourceId
    );
    const appliedHere =
        result.status === 'applied' && base === result.state && !pending.length;
    const agreeingM3uSave =
        result.status === 'conflict' &&
        !conflict &&
        base.member &&
        entry.address.content.provider === 'm3u';
    const media =
        base.snapshot?.identityConflict || !source
            ? undefined
            : appliedHere || agreeingM3uSave
              ? (favoriteMedia(entry) ?? entry.media)
              : (resolveFavoriteMedia(source, entry.address, base.snapshot) ??
                entry.media);
    const applied: SharedFavoriteEntry = {
        ...entry,
        media,
        editMedia:
            conflict || pending.length
                ? (favoriteMedia(entry) ?? null)
                : undefined,
        importOperations: entry.importOperations?.filter((id) =>
            pending.some(({ operation }) => operation.operationId === id)
        ),
        localEdits: pending.length || conflict ? entry.localEdits : undefined,
        record: {
            ...entry.record,
            base,
            pending,
            state,
            conflict: conflict ? base : undefined,
        },
    };
    return {
        ...data,
        sharedFavorites: { ...data.sharedFavorites, [key]: applied },
    };
}

/** Merges one source's server page state; must run inside `update()`. */
export function mergeFavoriteSource(
    data: UserData,
    source: Source,
    context: FavoriteSourceContext,
    entries: FavoriteList['entries'],
    media: Map<string, Media> | undefined,
    localMatches = new Map<string, Media>()
): UserData {
    if (
        source.libraryId !== context.sourceId ||
        source.provider !== context.provider
    )
        throw new FavoritesError('Shared favorite source mismatch.');
    const previous = favoriteSourceContext(data, context.sourceId);
    if (previous && previous.sourceIncarnation !== context.sourceIncarnation)
        data = retireFavoriteContexts(data, [context.sourceId]);
    const sharedFavorites = { ...data.sharedFavorites };
    for (const entry of entries) {
        const address = parseFavoriteAddress(entry.address);
        assertFavoriteState(entry.state);
        if (
            address.instanceId !== data.library?.instanceId ||
            address.sourceId !== context.sourceId ||
            address.sourceIncarnation !== context.sourceIncarnation ||
            address.content.provider !== context.provider
        )
            throw new FavoritesError('Shared favorite scope mismatch.');
        const key = favoriteAddressKey(address);
        const current = sharedFavorites[key];
        if (
            current &&
            latestFavoriteBase(current).revision > entry.state.revision
        ) {
            if (
                address.content.provider === 'm3u' &&
                entry.state.member &&
                media &&
                current.record.state.member
            )
                sharedFavorites[key] = {
                    ...current,
                    media: media.get(key),
                    m3uMissing: !media.has(key),
                };
            continue;
        }
        const base = entry.state;
        const hasEdit =
            current?.record.conflict || current?.record.pending.length;
        sharedFavorites[key] = {
            address,
            archiveMedia: localMatches.get(key) ?? current?.archiveMedia,
            m3uMissing:
                address.content.provider === 'm3u' &&
                base.member &&
                (media
                    ? !media.has(key)
                    : !!current?.record.base.member && !!current.m3uMissing),
            editMedia:
                hasEdit && current
                    ? (favoriteMedia(current) ?? null)
                    : undefined,
            media: entry.state.snapshot?.identityConflict
                ? undefined
                : ((media ? media.get(key) : current?.media) ??
                  (!entry.state.member ? localMatches.get(key) : undefined)),
            importOperations: current?.importOperations,
            localEdits: current?.localEdits,
            record:
                current?.record.conflict || current?.record.pending.length
                    ? {
                          ...current.record,
                          base,
                          state: current.record.conflict
                              ? current.record.state
                              : projectPending(base, current.record.pending),
                          ...(current.record.conflict
                              ? { conflict: base }
                              : {}),
                      }
                    : {
                          ...current?.record,
                          state: base,
                          base,
                          pending: [],
                          conflict: undefined,
                      },
        };
    }
    return discardFavoriteIntents(
        mergeFavoriteProjection(data, sharedFavorites, context)
    );
}

export {
    discardFavoriteIntents,
    setFavoriteConsent,
} from './favorites-archive';
export type { FavoriteSourceContext };
