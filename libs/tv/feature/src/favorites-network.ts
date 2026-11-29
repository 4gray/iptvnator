import {
    favoriteSourceContext,
    xtreamFavoriteIdentityConflicts,
    xtreamMediaFavoriteHints,
} from '@iptvnator/tv/util';
import {
    commitFavoriteResult,
    favoriteEditKey,
    FavoritesError,
    findLocalM3uFavorite,
    mediaFavoriteReference,
    pendingFavorites,
    queueFavorite,
    resolveFavoriteConflict,
    retireFavoriteContexts,
    isFavoriteIn,
    matchingFavorites,
    ServerFavorites,
    type FavoriteSourceContext,
    type UserDataRepository,
} from '@iptvnator/tv/data-access';
import {
    favoriteAddressKey,
    type FavoriteReference,
} from '@iptvnator/shared/interfaces/favorites-sync';
import type { Media, Source, UserData } from '@iptvnator/tv/util';

export function serverFor(
    data: UserData,
    cache: { current?: ServerFavorites },
    repo: UserDataRepository
) {
    const library = data.library;
    if (!library) return undefined;
    const { url, token, instanceId } = library;
    if (!cache.current?.matches(url, token, instanceId))
        cache.current = new ServerFavorites(url, token, instanceId, {
            refused: library.favoritesAccessRefused === true,
            save: (refused) =>
                repo.update((current) =>
                    sameConnection(current, data) &&
                    current.library?.favoritesAccessRefused !== refused
                        ? {
                              ...current,
                              library: {
                                  ...current.library!,
                                  favoritesAccessRefused: refused,
                              },
                          }
                        : current
                ),
        });
    return cache.current;
}

export function sameConnection(current: UserData, start: UserData) {
    return (
        !!current.library &&
        current.library.instanceId === start.library?.instanceId &&
        current.library.url === start.library.url &&
        current.library.token === start.library.token
    );
}

export function ownsLibrary(current: UserData, start: UserData) {
    return (
        sameConnection(current, start) &&
        current.favoritesConsent === start.favoritesConsent &&
        current.favoritesMode === start.favoritesMode
    );
}

export const staleFavoriteEdit = () =>
    new FavoritesError(
        'The server source changed. Refresh favorites and select the item again.',
        'stale_edit'
    );

export const favoriteEditScope = (data: UserData, incarnation?: string) =>
    JSON.stringify([data.favoritesConsent, incarnation]);

export const favoriteRefreshScope = (data: UserData) =>
    JSON.stringify([
        data.favoritesMode,
        data.favoritesConsent,
        data.library?.instanceId,
        data.library?.url,
        data.library?.token,
        data.backend,
        data.backendToken,
    ]);

export const favoriteSelectionIncarnation = (item: Media) =>
    item.raw.sharedFavoriteEditIncarnation === undefined
        ? item.raw.sharedFavoriteIncarnation
        : item.raw.sharedFavoriteEditIncarnation;

export async function applyFavoriteChoice(
    repo: UserDataRepository,
    server: ServerFavorites | undefined,
    start: UserData,
    key: string,
    choice: boolean | 'remove'
) {
    const entry = start.sharedFavorites[key];
    if (!entry) return;
    const source = start.sources.find(
        (item) => item.libraryId === entry.address.sourceId
    );
    let localMatch: Media | undefined;
    const cached = favoriteSourceContext(start, entry.address.sourceId);
    if (!server || !source || !cached)
        throw new FavoritesError(
            'Reconnect the library before resolving favorites.'
        );
    const signal = new AbortController().signal;
    await server.verify(signal);
    const context = await contextFor(server, start, source, signal);
    if (context.sourceIncarnation !== entry.address.sourceIncarnation)
        throw new FavoritesError(
            'Refresh the server sources to continue.',
            'source_changed'
        );
    const { content } = entry.address;
    if (choice === 'remove' && content.provider === 'm3u')
        localMatch = await findLocalM3uFavorite(
            start.favorites,
            source,
            content,
            context.sourceIncarnation
        );
    await repo.update((current) => {
        if (
            !ownsLibrary(current, start) ||
            (source && !ownsSource(current, source))
        )
            return current;
        const record = current.sharedFavorites[key]?.record;
        const expected = entry.record;
        if (
            !record ||
            record.base.revision !== expected.base.revision ||
            record.conflict?.revision !== expected.conflict?.revision ||
            record.state.revision !== expected.state.revision ||
            record.state.member !== expected.state.member ||
            record.pending.length !== expected.pending.length ||
            record.pending.some(
                (intent, index) =>
                    intent.operation.operationId !==
                    expected.pending[index].operation.operationId
            ) ||
            favoriteSourceContext(current, entry.address.sourceId)
                ?.sourceIncarnation !== entry.address.sourceIncarnation
        )
            throw new FavoritesError(
                'The favorite changed during synchronization. Review the current choice.'
            );
        if (!server?.canQueueOffline)
            throw new FavoritesError('The library refused access.');
        return resolveFavoriteConflict(current, key, choice, localMatch);
    });
}

export function ownsSource(data: UserData, source: Source) {
    return data.sources.some(
        (current) =>
            current.id === source.id &&
            current.libraryId === source.libraryId &&
            current.provider === source.provider &&
            current.m3uItems === source.m3uItems
    );
}

export async function contextFor(
    server: ServerFavorites,
    data: UserData,
    source: Source,
    signal: AbortSignal,
    verified?: FavoriteSourceContext
) {
    const context =
        verified ?? (await server.context(source.libraryId!, signal));
    if (context.provider !== source.provider)
        throw new FavoritesError(
            'Refresh the server sources to continue.',
            'source_changed'
        );
    if (
        context.sourceIncarnation !==
        favoriteSourceContext(data, context.sourceId)?.sourceIncarnation
    )
        await server.verifySource(source, signal);
    return context;
}

export async function contextForEdit(
    server: ServerFavorites,
    data: UserData,
    source: Source,
    cached: FavoriteSourceContext | undefined,
    signal: AbortSignal
) {
    let context: FavoriteSourceContext;
    try {
        await server.verify(signal);
        context = await server.context(source.libraryId!, signal);
    } catch (failure) {
        if (
            cached &&
            server.canQueueOffline &&
            (!(failure instanceof FavoritesError) || failure.retryable)
        )
            return { context: cached, offline: true };
        throw failure;
    }
    return {
        context: await contextFor(server, data, source, signal, context),
        offline: false,
    };
}

export async function retireContext(
    repo: UserDataRepository,
    start: UserData,
    sourceId: string,
    incarnation: string | undefined,
    signal: AbortSignal
) {
    await repo.update((current) => {
        if (
            signal.aborted ||
            !ownsLibrary(current, start) ||
            favoriteSourceContext(current, sourceId)?.sourceIncarnation !==
                incarnation
        )
            return current;
        return retireFavoriteContexts(current, [sourceId]);
    });
}

export async function uploadLocalFavorites(
    repo: UserDataRepository,
    server: ServerFavorites,
    start: UserData,
    signal: AbortSignal,
    verified: ReadonlyMap<string, string>
) {
    let skipped = 0;
    const sources = new Map(start.sources.map((source) => [source.id, source]));
    const candidates: {
        item: Media;
        source: Source;
        context: FavoriteSourceContext;
        content: FavoriteReference;
    }[] = [];
    for (const item of start.favorites) {
        if (signal.aborted || !ownsLibrary(repo.data, start)) break;
        const source = sources.get(item.sourceId);
        const context =
            source?.libraryId &&
            favoriteSourceContext(repo.data, source.libraryId);
        const incarnation =
            item.raw.sharedFavoriteIncarnation ??
            item.raw.sharedFavoriteEditIncarnation;
        if (
            !source ||
            !context ||
            verified.get(context.sourceId) !== context.sourceIncarnation ||
            (typeof incarnation === 'string' &&
                incarnation !== context.sourceIncarnation)
        ) {
            skipped++;
            continue;
        }
        const content = await mediaFavoriteReference(item, source, {
            requireEpisodeList: true,
        });
        if (!content) {
            skipped++;
            continue;
        }
        candidates.push({ item, source, context, content });
    }
    if (!candidates.length) return skipped;
    await repo.update((latest) => {
        if (signal.aborted || !ownsLibrary(latest, start)) return latest;
        const archive = new Set(latest.favorites);
        const xtream = new Map<string, Media[]>();
        for (const item of archive) {
            if (sources.get(item.sourceId)?.provider !== 'xtream') continue;
            const key = favoriteEditKey(item, 'xtream');
            const group = xtream.get(key);
            if (group) group.push(item);
            else xtream.set(key, [item]);
        }
        const sharedDraft = { ...latest.sharedFavorites };
        let current = latest;
        for (const { item, source, context, content } of candidates) {
            const stillFavorite =
                source.provider === 'xtream'
                    ? matchingFavorites(
                          xtream.get(favoriteEditKey(item, 'xtream')) ?? [],
                          item,
                          'xtream'
                      ).length > 0
                    : archive.has(item) ||
                      isFavoriteIn(latest.favorites, item, latest.sources);
            if (
                !ownsSource(current, source) ||
                !stillFavorite ||
                favoriteSourceContext(current, context.sourceId)
                    ?.sourceIncarnation !== context.sourceIncarnation
            )
                continue;
            if (!server.canQueueOffline)
                throw new FavoritesError('The library refused access.');
            const key = favoriteAddressKey({
                instanceId: start.library!.instanceId,
                scope: 'shared',
                sourceId: context.sourceId,
                sourceIncarnation: context.sourceIncarnation,
                content,
            });
            const record = sharedDraft[key]?.record;
            if (record?.state.member) {
                if (
                    content.provider === 'xtream' &&
                    xtreamFavoriteIdentityConflicts(
                        record.state.snapshot,
                        xtreamMediaFavoriteHints(item)
                    )
                )
                    skipped++;
                continue;
            }
            if (record?.base.revision || record?.pending.length) {
                skipped++;
                continue;
            }
            current = queueFavorite(
                current,
                source,
                item,
                true,
                context,
                content,
                start.favoritesConsent,
                current.favoritesDeviceId,
                { importing: true, sharedDraft }
            ).data;
        }
        return current;
    });
    return skipped;
}

export async function deliver(
    repo: UserDataRepository,
    server: ServerFavorites,
    start: UserData,
    signal: AbortSignal,
    verified: ReadonlyMap<string, string>
) {
    const failedSources = new Set<string>();
    const failures: unknown[] = [];
    while (!signal.aborted && ownsLibrary(repo.data, start)) {
        const next = pendingFavorites(repo.data).find(
            ({ entry: { address } }) =>
                verified.get(address.sourceId) === address.sourceIncarnation &&
                !failedSources.has(address.sourceId)
        );
        if (!next) {
            if (failures.length) throw failures[0];
            return;
        }
        const head = next.entry.record.pending[0];
        try {
            const result = await server.apply(
                head.address,
                head.operation,
                signal
            );
            await repo.update((current) =>
                !signal.aborted && ownsLibrary(current, start)
                    ? commitFavoriteResult(
                          current,
                          next.key,
                          head.operation.operationId,
                          result
                      )
                    : current
            );
        } catch (failure) {
            if (
                signal.aborted ||
                !server.canQueueOffline ||
                (failure instanceof FavoritesError && failure.accessDenied)
            )
                throw failure;
            if (failure instanceof FavoritesError && failure.sourceRetired)
                await retireContext(
                    repo,
                    start,
                    head.address.sourceId,
                    head.address.sourceIncarnation,
                    signal
                );
            else {
                failedSources.add(head.address.sourceId);
                failures.push(failure);
            }
        }
    }
}
