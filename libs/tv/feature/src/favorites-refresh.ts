import { favoriteSourceContext } from '@iptvnator/tv/util';
import {
    FavoritesError,
    type FavoriteM3uCatalogs,
    mergeFavoriteSource,
    favoriteMedia,
    mediaFavoriteReference,
    ProviderTransport,
    matchesFavoriteIncarnation,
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
    let failed = 0;
    let requiresLibraryRefresh = false;
    const verified = new Map<string, string>();
    const deferred: ((
        signal: AbortSignal,
        refresh: boolean,
        failed: Map<string, string>
    ) => Promise<void>)[] = [];
    for (const source of start.sources) {
        if (signal.aborted || !ownsLibrary(repo.data, start)) break;
        if (!source.libraryId) continue;
        if (!ownsSource(repo.data, source)) {
            failed++;
            requiresLibraryRefresh = true;
            continue;
        }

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
                failed++;
                requiresLibraryRefresh = true;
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
            failed++;
            if (failure instanceof FavoritesError && failure.sourceRetired) {
                await retireContext(repo, start, sourceId, previous, signal);
                requiresLibraryRefresh = true;
            }
            continue;
        }

        const localMatches = new Map<string, Media>();
        if (source.provider === 'm3u' && entries.length) {
            for (const item of repo.data.favorites) {
                if (
                    item.sourceId !== source.id ||
                    signal.aborted ||
                    !matchesFavoriteIncarnation(item, context.sourceIncarnation)
                )
                    continue;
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
        const resolve = (jobSignal = signal, force = false) =>
            resolveFavoriteEntries(
                source,
                entries,
                transport,
                jobSignal,
                catalogs,
                refresh || force
            );
        const merge = (
            media: Map<string, Media> | undefined,
            incarnations: (string | undefined)[],
            jobSignal = signal,
            generation?: number
        ) =>
            repo.update((current) =>
                !jobSignal.aborted &&
                (generation === undefined ||
                    generation === catalogs.generation(source)) &&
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

        if (
            source.provider === 'm3u' &&
            entries.some(({ state }) => state.member)
        ) {
            await merge(undefined, [previous, context.sourceIncarnation]);
            const generation = catalogs.generation(source);
            deferred.push(async (hydrationSignal, force, failures) => {
                if (
                    hydrationSignal.aborted ||
                    generation !== catalogs.generation(source) ||
                    !ownsLibrary(repo.data, start) ||
                    !ownsSource(repo.data, source) ||
                    favoriteSourceContext(repo.data, sourceId)
                        ?.sourceIncarnation !== context.sourceIncarnation
                )
                    return;
                const media = await resolve(hydrationSignal, force).catch(
                    (failure: unknown) => {
                        if (hydrationSignal.aborted) throw failure;
                        if (generation === catalogs.generation(source))
                            failures.set(sourceId, context.sourceIncarnation);
                        return undefined;
                    }
                );
                if (media)
                    await merge(
                        media,
                        [context.sourceIncarnation],
                        hydrationSignal,
                        generation
                    );
            });
        } else {
            const media = await resolve();
            await merge(media, [previous, context.sourceIncarnation]);
        }
        verified.set(sourceId, context.sourceIncarnation);
    }
    const hydrate = async (hydrationSignal = signal, force = false) => {
        const failures = new Map<string, string>();
        for (const resolve of deferred)
            await resolve(hydrationSignal, force, failures);
        return failures;
    };
    const summary = (skipped: number, failures = new Map<string, string>()) => {
        const retiredSources = [...verified].filter(
            ([id, incarnation]) =>
                favoriteSourceContext(repo.data, id)?.sourceIncarnation !==
                incarnation
        ).length;
        const providerFailures = [...failures].filter(
            ([id, incarnation]) =>
                verified.get(id) === incarnation &&
                favoriteSourceContext(repo.data, id)?.sourceIncarnation ===
                    incarnation
        ).length;
        const failedSources = failed + providerFailures + retiredSources;
        const active = Object.values(repo.data.sharedFavorites).filter(
            (entry) =>
                entry.record.state.member &&
                verified.get(entry.address.sourceId) ===
                    entry.address.sourceIncarnation &&
                favoriteSourceContext(repo.data, entry.address.sourceId)
                    ?.sourceIncarnation === entry.address.sourceIncarnation
        );
        const unavailable = active.filter((entry) =>
            entry.address.content.provider === 'm3u'
                ? entry.m3uMissing === true
                : !favoriteMedia(entry)
        ).length;
        const loading = active.some(
            (entry) =>
                entry.address.content.provider === 'm3u' &&
                !entry.m3uMissing &&
                !favoriteMedia(entry) &&
                failures.get(entry.address.sourceId) !==
                    entry.address.sourceIncarnation
        );
        return [
            failedSources
                ? verified.size > retiredSources
                    ? 'Partially synchronized'
                    : 'Not synchronized'
                : 'Synced',
            failedSources
                ? `${failedSources} sources could not be refreshed`
                : '',
            requiresLibraryRefresh || retiredSources
                ? 'Refresh library sources'
                : '',
            unavailable ? `${unavailable} server favorites unavailable` : '',
            skipped ? `${skipped} TV favorites kept local` : '',
            loading ? 'Loading favorites' : '',
        ]
            .filter(Boolean)
            .join(' · ');
    };
    return {
        verified,
        hydrate,
        summary,
        async status(skipped: number, hydrationSignal = signal, force = false) {
            return summary(skipped, await hydrate(hydrationSignal, force));
        },
    };
}
