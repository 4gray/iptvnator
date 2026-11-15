import {
    FavoritesError,
    type FavoriteM3uCatalogs,
    mergeFavoriteSource,
    mediaFavoriteReference,
    ProviderTransport,
    resolveFavoriteEntries,
    type ServerFavorites,
    type FavoriteSourceContext,
    type UserDataRepository,
} from '@iptvnator/tv/data-access';
import { favoriteAddressKey } from '@iptvnator/shared/interfaces/favorites-sync';
import type { Media, UserData } from '@iptvnator/tv/util';
import {
    contextFor,
    ownsLibrary,
    ownsSource,
    retireContext,
} from './favorites-network';

export async function refreshSources(
    repo: UserDataRepository,
    server: ServerFavorites,
    start: UserData,
    signal: AbortSignal,
    catalogs: FavoriteM3uCatalogs,
    refresh: boolean
) {
    const transport = start.backend
        ? new ProviderTransport(start.backend, start.backendToken)
        : undefined;
    let unresolved = 0;
    const deferred: (() => Promise<number>)[] = [];
    for (const source of start.sources) {
        if (signal.aborted || !ownsLibrary(repo.data, start)) break;
        if (!source.libraryId || !ownsSource(repo.data, source)) continue;

        const sourceId = source.libraryId;
        const previous =
            repo.data.sharedFavoriteContexts[sourceId]?.sourceIncarnation;
        let context: FavoriteSourceContext;
        let entries: Awaited<ReturnType<ServerFavorites['listAll']>>;
        try {
            context = await contextFor(server, repo.data, source, signal);
            entries = await server.listAll(sourceId, signal);
            const latest = await server.context(sourceId, signal);
            if (latest.sourceIncarnation !== context.sourceIncarnation) {
                await retireContext(repo, start, sourceId, previous, signal);
                continue;
            }
        } catch (failure) {
            if (!(failure instanceof FavoritesError && failure.sourceRetired))
                throw failure;
            await retireContext(repo, start, sourceId, previous, signal);
            continue;
        }

        const localMatches = new Map<string, Media>();
        if (
            source.provider === 'm3u' &&
            entries.some(({ state }) => !state.member)
        ) {
            for (const item of repo.data.favorites) {
                if (item.sourceId !== source.id || signal.aborted) continue;
                const content = await mediaFavoriteReference(item, source);
                if (!content) continue;
                localMatches.set(
                    favoriteAddressKey({
                        instanceId: server.instanceId,
                        scope: 'shared',
                        sourceId,
                        sourceIncarnation: context.sourceIncarnation,
                        content,
                    }),
                    item
                );
            }
        }
        const resolve = () =>
            resolveFavoriteEntries(
                source,
                entries,
                transport,
                signal,
                catalogs,
                refresh
            );
        const merge = (
            media: Map<string, Media> | undefined,
            incarnations: (string | undefined)[]
        ) =>
            repo.update((current) =>
                !signal.aborted &&
                ownsLibrary(current, start) &&
                ownsSource(current, source) &&
                incarnations.includes(
                    current.sharedFavoriteContexts[sourceId]?.sourceIncarnation
                )
                    ? mergeFavoriteSource(
                          current,
                          source,
                          context,
                          entries,
                          media,
                          localMatches
                      )
                    : current
            );
        const unresolvedCount = (media: Map<string, Media> | undefined) =>
            entries.filter(
                ({ address, state }) =>
                    state.member && !media?.has(favoriteAddressKey(address))
            ).length;

        if (
            source.provider === 'm3u' &&
            entries.some(({ state }) => state.member)
        ) {
            await merge(undefined, [previous, context.sourceIncarnation]);
            deferred.push(async () => {
                if (signal.aborted) return 0;
                const media = await resolve().catch((failure: unknown) => {
                    if (signal.aborted) throw failure;
                    return undefined;
                });
                if (media) await merge(media, [context.sourceIncarnation]);
                return unresolvedCount(media);
            });
        } else {
            const media = await resolve();
            await merge(media, [previous, context.sourceIncarnation]);
            unresolved += unresolvedCount(media);
        }
    }
    return async () => {
        const remaining = await Promise.all(
            deferred.map((resolve) => resolve())
        );
        return remaining.reduce((count, value) => count + value, unresolved);
    };
}
