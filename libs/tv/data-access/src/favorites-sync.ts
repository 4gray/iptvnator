import { createRandomId } from '@iptvnator/shared/interfaces';
import {
    applyFavoriteOperation,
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
    type FavoriteState,
} from '@iptvnator/shared/interfaces/favorites-sync';
import type {
    Media,
    SharedFavoriteEntry,
    Source,
    UserData,
} from '@iptvnator/tv/util';
import {
    FavoriteM3uCatalogs,
    mediaFavoriteSnapshot,
    isEmbeddedStalkerFavorite,
    resolveFavoriteMedia,
    resolveM3uFavoriteMedia,
    xtreamFavoriteIdentityConflicts,
} from './favorites-refs';
import { activeFavoriteEntries, favoriteMedia } from './favorites-projection';
import { FavoritesError } from './favorites-error';
import {
    latestFavoriteBase,
    retireFavoriteContexts,
} from './favorites-archive';
import type { ProviderTransport } from './transport';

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
    { importing = false, replaceConflictingIdentity = false } = {}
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
    const base = current ? latestFavoriteBase(current) : emptyFavoriteState();
    const pending = (current?.record.pending ?? []).filter(
        (intent) => intent.consentGeneration === consent
    );
    const state = projectPending(base, pending);
    const preceding = pending[pending.length - 1];
    const snapshot =
        item &&
        ('sourceId' in item ? mediaFavoriteSnapshot(item, content) : item);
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
                { address, consentGeneration: consent, operation },
            ],
            conflict: undefined,
            local: undefined,
            localOnly: false,
        },
        editMedia:
            item && 'sourceId' in item
                ? item
                : ((current && favoriteMedia(current)) ?? null),
        importOperations: importing
            ? [...(current?.importOperations ?? []), operation.operationId]
            : current?.importOperations,
    };
    return {
        data: {
            ...data,
            sharedFavorites: { ...data.sharedFavorites, [key]: entry },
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
        result.status === 'conflict' ? [] : entry.record.pending.slice(1);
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

function projectPending(
    base: FavoriteState,
    pending: SharedFavoriteEntry['record']['pending']
): FavoriteState {
    return pending.reduce(
        (state, { operation }) =>
            applyFavoriteOperation(state, {
                ...operation,
                expectedRevision: state.revision,
            }).state,
        base
    );
}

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
    const m3uIndex =
        source.provider === 'm3u' && entries.some(({ state }) => state.member)
            ? await catalogs.index(source, transport, signal, refresh)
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
    const previous = data.sharedFavoriteContexts[context.sourceId];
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
        )
            continue;
        const base = entry.state;
        const hasEdit =
            current?.record.conflict || current?.record.pending.length;
        sharedFavorites[key] = {
            address,
            m3uMissing:
                address.content.provider === 'm3u' &&
                base.member &&
                !!media &&
                !media.has(key),
            editMedia:
                hasEdit && current
                    ? (favoriteMedia(current) ?? null)
                    : undefined,
            media: entry.state.snapshot?.identityConflict
                ? undefined
                : ((media ? media.get(key) : current?.media) ??
                  (!entry.state.member ? localMatches.get(key) : undefined)),
            importOperations: current?.importOperations,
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
    return discardFavoriteIntents({
        ...data,
        sharedFavorites,
        sharedFavoriteContexts: {
            ...data.sharedFavoriteContexts,
            [context.sourceId]: context,
        },
    });
}

export function discardFavoriteIntents(data: UserData): UserData {
    const sharedFavorites = { ...data.sharedFavorites };
    for (const [key, entry] of Object.entries(sharedFavorites)) {
        const pending = entry.record.pending;
        const live = pending.filter(
            (intent) => intent.consentGeneration === data.favoritesConsent
        );
        if (
            live.length === pending.length &&
            !(entry.record.conflict && !data.favoritesConsent)
        )
            continue;
        const base = latestFavoriteBase(entry);
        sharedFavorites[key] = {
            ...entry,
            editMedia: live.length ? (favoriteMedia(entry) ?? null) : undefined,
            importOperations: entry.importOperations?.filter((id) =>
                live.some(({ operation }) => operation.operationId === id)
            ),
            record: {
                ...entry.record,
                base,
                state: projectPending(base, live),
                pending: live,
                conflict: undefined,
            },
        };
    }
    return { ...data, sharedFavorites };
}

export type { FavoriteSourceContext };
