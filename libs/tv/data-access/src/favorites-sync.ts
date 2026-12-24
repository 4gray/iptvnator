import type { ProviderGateway } from './gateway';
import { validList } from './catalog-cache';
import { activeFavorite } from './favorites-scope';
import { userDataScope, retainUserDataScope } from './profile-runtime-owner';
import { createRandomId } from '@iptvnator/shared/interfaces';
import {
    assertFavoriteState,
    emptyFavoriteState,
    favoriteAddressKey,
    favoriteReferenceKey,
    parseFavoriteAddress,
    parseFavoriteOperation,
    type FavoriteAddress,
    type FavoriteList,
    type FavoriteResult,
    type FavoriteSourceContext,
} from '@iptvnator/shared/interfaces/favorites-sync';
import type {
    Media,
    SharedFavoriteEntry,
    Source,
    UserData,
} from '@iptvnator/tv/util';
import {
    m3uFavoriteIndex,
    mediaFavoriteSnapshot,
    mediaFavoriteReference,
    resolveFavoriteMedia,
    resolveM3uFavoriteMedia,
} from './favorites-refs';
import { FavoritesError } from './favorites-server';

const latestBase = (entry: SharedFavoriteEntry) =>
    entry.record.conflict &&
    entry.record.conflict.revision > entry.record.base.revision
        ? entry.record.conflict
        : entry.record.base;

/** Queues an optimistic member edit. Returns the pending intent for delivery. */
export function queueFavorite(
    data: UserData,
    source: Source,
    item: Media,
    member: boolean,
    context: FavoriteSourceContext,
    content: FavoriteAddress['content'],
    consent: string,
    deviceId: string,
    importOnly = false
): { data: UserData; entry: SharedFavoriteEntry } {
    if (!data.library)
        throw new FavoritesError('The server library is not connected.');
    if (
        source.libraryId !== context.sourceId ||
        source.provider !== context.provider
    )
        throw new FavoritesError('Shared favorite source mismatch.');
    const address: FavoriteAddress = {
        instanceId: data.library.instanceId,
        scope: userDataScope(data),
        sourceId: context.sourceId,
        sourceIncarnation: context.sourceIncarnation,
        content,
    };
    const key = favoriteAddressKey(address);
    const current = data.sharedFavorites[key];
    const state =
        current?.record.conflict ??
        current?.record.state ??
        emptyFavoriteState();
    const operation = parseFavoriteOperation({
        operationId: createRandomId(),
        deviceId,
        expectedRevision: state.revision,
        member,
        snapshot: mediaFavoriteSnapshot(item, content),
    });
    const entry: SharedFavoriteEntry = {
        ...current,
        address,
        record: {
            ...current?.record,
            base: current?.record.base ?? emptyFavoriteState(),
            state: {
                revision: state.revision + 1,
                member,
                ...(operation.snapshot ? { snapshot: operation.snapshot } : {}),
            },
            pending: [
                ...(current?.record.conflict
                    ? []
                    : (current?.record.pending ?? [])),
                { address, consentGeneration: consent, operation },
            ],
            conflict: undefined,
            local: undefined,
            localOnly: false,
        },
        media: item,
        importOnly,
    };
    return {
        data: retainUserDataScope(data, {
            ...data,
            sharedFavorites: { ...data.sharedFavorites, [key]: entry },
        }),
        entry,
    };
}

/** Deliverable head intents for the current consent generation. */
export function pendingFavorites(data: UserData): {
    key: string;
    entry: SharedFavoriteEntry;
}[] {
    return Object.entries(data.sharedFavorites)
        .filter(
            ([, entry]) =>
                entry.record.pending[0]?.consentGeneration ===
                    data.favoritesConsent &&
                data.favoritesMode === 'shared' &&
                !entry.record.conflict &&
                activeFavorite(data, entry)
        )
        .map(([key, entry]) => ({ key, entry }));
}

/** Conflicting offline edits wait for an explicit TV/server choice. */
export function commitFavoriteResult(
    data: UserData,
    key: string,
    operationId: string,
    result: FavoriteResult
): { data: UserData; delivered: boolean; rebased: boolean } {
    const entry = data.sharedFavorites[key];
    const head = entry?.record.pending[0];
    if (
        !entry ||
        head?.operation.operationId !== operationId ||
        head.consentGeneration !== data.favoritesConsent ||
        data.favoritesMode !== 'shared' ||
        !activeFavorite(data, entry)
    )
        return { data, delivered: false, rebased: false };
    const base =
        result.state.revision >= latestBase(entry).revision
            ? result.state
            : latestBase(entry);
    if (
        result.status === 'conflict' &&
        head.operation.member !== base.member &&
        !entry.importOnly
    ) {
        return {
            data: retainUserDataScope(data, {
                ...data,
                sharedFavorites: {
                    ...data.sharedFavorites,
                    [key]: {
                        ...entry,
                        record: { ...entry.record, base, conflict: base },
                    },
                },
            }),
            delivered: false,
            rebased: false,
        };
    }

    const pending = entry.record.pending.slice(1);
    const applied: SharedFavoriteEntry = {
        ...entry,
        record: {
            ...entry.record,
            base,
            pending,
            state: pending.length ? entry.record.state : base,
            conflict: undefined,
        },
    };
    return {
        data: retainUserDataScope(data, {
            ...data,
            sharedFavorites: { ...data.sharedFavorites, [key]: applied },
        }),
        delivered: true,
        rebased: false,
    };
}

/** Resolve only this record; choosing TV creates a fresh idempotency receipt. */
export function resolveFavoriteConflict(
    data: UserData,
    key: string,
    local: boolean
): UserData {
    const entry = data.sharedFavorites[key];
    if (
        !entry?.record.conflict ||
        !activeFavorite(data, entry) ||
        data.favoritesMode !== 'shared'
    )
        return data;
    const base = entry.record.base;
    const next = retainUserDataScope(data, {
        ...data,
        sharedFavorites: {
            ...data.sharedFavorites,
            [key]: {
                ...entry,
                record: {
                    ...entry.record,
                    base,
                    state: base,
                    pending: [],
                    conflict: undefined,
                },
            },
        },
    });
    const source = data.sources.find((s) => s.id === entry.media?.sourceId);
    if (!local || !source || !entry.media) return next;
    return queueFavorite(
        next,
        source,
        entry.media,
        entry.record.state.member,
        {
            sourceId: entry.address.sourceId,
            sourceIncarnation: entry.address.sourceIncarnation,
            provider: entry.address.content.provider,
        },
        entry.address.content,
        data.favoritesConsent,
        data.favoritesDeviceId
    ).data;
}

/**
 * Async phase of a refresh: resolves a TV item for every member entry that a
 * sync merge may create or update. Runs outside the persistence update.
 */
export async function resolveFavoriteEntries(
    source: Source,
    entries: FavoriteList['entries'],
    gateway?: ProviderGateway,
    signal = new AbortController().signal,
    localFavorites: readonly Media[] = []
): Promise<Map<string, Media>> {
    const media = new Map<string, Media>();
    let items = source.m3uItems ?? [];
    if (
        source.provider === 'm3u' &&
        !source.m3uItems &&
        gateway &&
        entries.length
    ) {
        try {
            const parsed = (await gateway.request(
                source,
                'parse',
                {},
                signal
            )) as {
                playlist?: { items?: unknown };
            };
            items = validList(parsed?.playlist?.items);
        } catch (failure) {
            if (signal.aborted) throw failure;
            // Membership remains authoritative when display metadata is unavailable.
        }
    }
    const m3uIndex =
        source.provider === 'm3u' ? await m3uFavoriteIndex(items) : undefined;
    const retained = new Map<string, Media>();
    if (source.provider === 'm3u') {
        for (const item of localFavorites) {
            if (item.sourceId !== source.id) continue;
            const reference = await mediaFavoriteReference(item, source);
            if (reference) retained.set(favoriteReferenceKey(reference), item);
        }
    }
    for (const entry of entries) {
        try {
            const address = parseFavoriteAddress(entry.address);
            const item =
                resolveFavoriteMedia(source, address, entry.state.snapshot) ??
                (m3uIndex
                    ? resolveM3uFavoriteMedia(source, address, m3uIndex)
                    : null) ??
                retained.get(favoriteReferenceKey(address.content));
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
    media: Map<string, Media>
): UserData {
    const sharedFavorites = { ...data.sharedFavorites };
    for (const entry of entries) {
        const address = parseFavoriteAddress(entry.address);
        assertFavoriteState(entry.state);
        if (
            address.scope !== userDataScope(data) ||
            address.instanceId !== data.library?.instanceId ||
            address.sourceId !== context.sourceId ||
            address.sourceIncarnation !== context.sourceIncarnation ||
            address.content.provider !== context.provider
        )
            throw new FavoritesError('Shared favorite scope mismatch.');
        const key = favoriteAddressKey(address);
        const current = sharedFavorites[key];
        if (current && latestBase(current).revision > entry.state.revision)
            continue;
        const base = entry.state;
        sharedFavorites[key] = {
            address,
            media: media.get(key) ?? current?.media,
            importOnly: current?.importOnly,
            record: current?.record.pending.length
                ? {
                      ...current.record,
                      base,
                      ...(current.record.conflict ? { conflict: base } : {}),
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
    // Intents from another consent generation can never be delivered;
    // revert their rows to the verified state so they cannot wedge the
    // queue or display phantom shared favorites.
    for (const [key, entry] of Object.entries(sharedFavorites)) {
        const pending = entry.record.pending;
        if (!pending.length) continue;
        const live = pending.filter(
            (intent) => intent.consentGeneration === data.favoritesConsent
        );
        if (live.length === pending.length) continue;
        const base = latestBase(entry);
        sharedFavorites[key] = {
            ...entry,
            record: {
                ...entry.record,
                base,
                state: live.length ? entry.record.state : base,
                pending: live,
                conflict: live.length ? entry.record.conflict : undefined,
            },
        };
    }
    return retainUserDataScope(data, { ...data, sharedFavorites });
}

/** Server member references, for import deduplication. */
export function serverMemberKeys(
    entries: FavoriteList['entries']
): Set<string> {
    const keys = new Set<string>();
    for (const entry of entries) {
        if (!entry.state.member) continue;
        try {
            keys.add(
                favoriteReferenceKey(
                    parseFavoriteAddress(entry.address).content
                )
            );
        } catch {
            /* Foreign rows are ignored by the merge anyway. */
        }
    }
    return keys;
}

export type { FavoriteSourceContext };
