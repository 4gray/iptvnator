import { favoriteSourceContext } from '@iptvnator/tv/util';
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
    let failed = 0;
    const verified = new Map<string, string>();
    const deferred: (() => Promise<number>)[] = [];
    for (const source of start.sources) {
        if (signal.aborted || !ownsLibrary(repo.data, start)) break;
        if (!source.libraryId || !ownsSource(repo.data, source)) continue;

        const sourceId = source.libraryId;
        const previous = favoriteSourceContext(
            repo.data,
            sourceId
        )?.sourceIncarnation;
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
            if (
                entries.some(
                    ({ address }) =>
                        address.sourceIncarnation !==
                            context.sourceIncarnation ||
                        address.content.provider !== context.provider
                )
            )
                throw new FavoritesError('Shared favorite scope mismatch.');
        } catch (failure) {
            if (
                signal.aborted ||
                (failure instanceof FavoritesError && failure.accessDenied)
            )
                throw failure;
            if (failure instanceof FavoritesError && failure.sourceRetired)
                await retireContext(repo, start, sourceId, previous, signal);
            else failed++;
            continue;
        }

        const localMatches = new Map<string, Media>();
        if (source.provider === 'm3u' && entries.length) {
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
                    favoriteSourceContext(current, sourceId)?.sourceIncarnation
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
                if (
                    signal.aborted ||
                    !ownsLibrary(repo.data, start) ||
                    !ownsSource(repo.data, source)
                )
                    return 0;
                const media = await resolve().catch((failure: unknown) => {
                    if (signal.aborted) throw failure;
                    failed++;
                    return undefined;
                });
                if (media) await merge(media, [context.sourceIncarnation]);
                return media
                    ? unresolvedCount(media)
                    : Object.values(repo.data.sharedFavorites).filter(
                          (entry) =>
                              entry.address.sourceId === sourceId &&
                              entry.address.sourceIncarnation ===
                                  context.sourceIncarnation &&
                              entry.record.state.member &&
                              entry.m3uMissing === true
                      ).length;
            });
        } else {
            const media = await resolve();
            await merge(media, [previous, context.sourceIncarnation]);
            unresolved += unresolvedCount(media);
        }
        verified.set(sourceId, context.sourceIncarnation);
    }
    return {
        verified,
        async status(skipped: number) {
            let unavailable = unresolved;
            for (const resolve of deferred) unavailable += await resolve();
            return [
                failed
                    ? verified.size
                        ? 'Partially synchronized'
                        : 'Not synchronized'
                    : 'Synced',
                failed ? `${failed} sources could not be refreshed` : '',
                unavailable
                    ? `${unavailable} server favorites unavailable`
                    : '',
                skipped ? `${skipped} TV favorites kept local` : '',
            ]
                .filter(Boolean)
                .join(' · ');
        },
    };
}
