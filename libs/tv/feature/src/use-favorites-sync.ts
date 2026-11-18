import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { createRandomId } from '@iptvnator/shared/interfaces';
import { favoriteAddressKey } from '@iptvnator/shared/interfaces/favorites-sync';
import {
    FavoritesError,
    FavoriteM3uCatalogs,
    favoriteDecisions,
    mediaFavoriteReference,
    queueFavorite,
    setFavoriteConsent,
    sharedFavoriteCounts,
    type UserDataRepository,
    favoriteItems,
    isFavoriteIn,
    xtreamFavoriteIdentityConflicts,
    xtreamMediaFavoriteHints,
} from '@iptvnator/tv/data-access';
import {
    contextForEdit,
    applyFavoriteChoice,
    uploadLocalFavorites,
    deliver,
    ownsLibrary,
    ownsSource,
    retireContext,
    serverFor,
    staleFavoriteEdit,
} from './favorites-network';
import { refreshSources } from './favorites-refresh';
import {
    LatestRequest,
    favoriteSourceContext,
    type Media,
    type UserData,
    type ProviderClient,
} from '@iptvnator/tv/util';
import type { useUserData } from './user-data';
import { useFavoriteSelection } from './use-favorite-selection';

const editScope = (data: UserData, incarnation?: string) =>
    JSON.stringify([data.favoritesConsent, incarnation]);

export function useFavoritesSync(
    data: UserData,
    ready: boolean,
    playing: boolean,
    repo: UserDataRepository,
    local: Pick<ReturnType<typeof useUserData>, 'favorite' | 'favoriteNotice'>,
    provider: { current?: ProviderClient }
) {
    const [busy, setBusy] = useState(false);
    const [status, setStatus] = useState('');
    const [error, setError] = useState('');
    const isPlaying = useRef(playing);
    isPlaying.current = playing;
    const lane = useRef(new LatestRequest());
    const m3u = useMemo(() => new FavoriteM3uCatalogs(), []);
    const running = useRef<AbortController>();
    const sendAgain = useRef(false);
    const connection = useRef<ReturnType<typeof serverFor>>();
    const verifiedSelections = useRef(new WeakMap<object, string>());

    function releaseSync(job: AbortController) {
        if (running.current !== job) return;
        running.current = undefined;
        setBusy(false);
        if (sendAgain.current) {
            sendAgain.current = false;
            void run();
        }
    }

    async function run(upload = false, manual = false) {
        const start = repo.data;
        const server = serverFor(start, connection, repo);
        if (start.favoritesMode !== 'shared' || !server) return;
        if (running.current) return;
        if (isPlaying.current) {
            if (manual)
                setError('Stop playback before refreshing shared favorites.');
            return;
        }
        const job = lane.current.start();
        running.current = job;
        setBusy(true);
        setError('');
        try {
            await server.verify(job.signal);
            const refresh = await refreshSources(
                repo,
                server,
                start,
                job.signal,
                m3u,
                manual
            );
            const skipped = upload
                ? await uploadLocalFavorites(
                      repo,
                      server,
                      start,
                      job.signal,
                      refresh.verified
                  )
                : 0;
            try {
                await deliver(
                    repo,
                    server,
                    start,
                    job.signal,
                    refresh.verified
                );
            } finally {
                releaseSync(job);
                if (server.canQueueOffline) {
                    const result = await refresh.status(skipped);
                    if (lane.current.owns(job) && ownsLibrary(repo.data, start))
                        setStatus(result);
                }
            }
        } catch (failure) {
            if (lane.current.owns(job) && ownsLibrary(repo.data, start)) {
                setStatus('Not synchronized');
                setError(
                    failure instanceof FavoritesError
                        ? failure.message
                        : 'Shared favorites could not be synchronized.'
                );
            }
        } finally {
            releaseSync(job);
        }
    }

    async function toggle(
        item: Media,
        start: UserData,
        member: boolean,
        selection: Media
    ): Promise<boolean> {
        const source = start.sources.find(
            (candidate) => candidate.id === item.sourceId
        );
        const server = serverFor(start, connection, repo);
        if (
            start.favoritesMode !== 'shared' ||
            !server ||
            !source?.libraryId ||
            item.kind === 'episode'
        )
            return false;
        const content = await mediaFavoriteReference(item, source);
        if (!content) return false;
        const sourceId = source.libraryId;
        const current = repo.data;
        if (!ownsLibrary(current, start) || !ownsSource(current, source))
            return true;
        const currentContext = favoriteSourceContext(current, sourceId);
        const verified = verifiedSelections.current.get(selection.raw);
        const currentScope = editScope(
            start,
            currentContext?.sourceIncarnation
        );
        const savedContext =
            favoriteSourceContext(start, sourceId) ??
            (verified === currentScope ? currentContext : undefined);
        const incarnation = savedContext?.sourceIncarnation;
        const existing =
            savedContext &&
            current.sharedFavorites[
                favoriteAddressKey({
                    instanceId: server.instanceId,
                    scope: 'shared',
                    sourceId,
                    sourceIncarnation: savedContext.sourceIncarnation,
                    content,
                })
            ]?.record;
        const differentSharedFavorite =
            content.provider === 'xtream' &&
            xtreamFavoriteIdentityConflicts(
                existing?.state.snapshot ?? existing?.base.snapshot,
                xtreamMediaFavoriteHints(item)
            );
        const signal = new AbortController().signal;
        try {
            const scope = editScope(start, incarnation);
            const selectedIncarnation =
                verifiedSelections.current.get(selection.raw) === scope
                    ? incarnation
                    : item.raw.sharedFavoriteIncarnation;
            if (
                (selectedIncarnation !== undefined &&
                    selectedIncarnation !== (incarnation ?? null)) ||
                favoriteSourceContext(current, sourceId)?.sourceIncarnation !==
                    incarnation
            )
                throw staleFavoriteEdit();
            if (
                !member &&
                (differentSharedFavorite ||
                    (!existing?.state.member &&
                        !existing?.base.revision &&
                        !existing?.pending.length)) &&
                isFavoriteIn(current.favorites, item, current.sources)
            ) {
                await local.favorite(item, false);
                return true;
            }
            const { context, offline } = await contextForEdit(
                server,
                current,
                source,
                savedContext,
                signal
            );
            if (incarnation && incarnation !== context.sourceIncarnation) {
                await retireContext(repo, start, sourceId, incarnation, signal);
                throw staleFavoriteEdit();
            }
            await repo.update((current) => {
                if (
                    !ownsLibrary(current, start) ||
                    !ownsSource(current, source)
                )
                    return current;
                if (offline && !server.canQueueOffline)
                    throw new FavoritesError('The library refused access.');
                const cached = favoriteSourceContext(
                    current,
                    sourceId
                )?.sourceIncarnation;
                if (
                    cached !== incarnation &&
                    (incarnation || cached !== context.sourceIncarnation)
                )
                    throw staleFavoriteEdit();
                const next = {
                    ...current,
                    sharedFavoriteContexts: {
                        ...current.sharedFavoriteContexts,
                        [sourceId]: context,
                    },
                };
                return queueFavorite(
                    next,
                    source,
                    item,
                    member,
                    context,
                    content,
                    start.favoritesConsent,
                    current.favoritesDeviceId
                ).data;
            });
            if (favoriteSourceContext(repo.data, sourceId) === context)
                verifiedSelections.current.set(
                    selection.raw,
                    editScope(start, context.sourceIncarnation)
                );
            local.favoriteNotice.clearError('Retry saving shared favorite');
            if (source.provider === 'm3u' && member) m3u.invalidate(source);
            if (running.current) sendAgain.current = true;
            else void run();
        } catch (failure) {
            if (failure instanceof FavoritesError && failure.sourceRetired)
                await retireContext(
                    repo,
                    start,
                    sourceId,
                    incarnation,
                    signal
                ).catch(() => undefined);
            if (
                !ownsLibrary(repo.data, start) ||
                !ownsSource(repo.data, source)
            )
                return true;
            if (
                failure instanceof FavoritesError &&
                (failure.code === 'stale_edit' || failure.sourceRetired)
            ) {
                local.favoriteNotice.setError(staleFavoriteEdit().message);
                if (running.current) sendAgain.current = true;
                else void run();
            } else if (
                failure instanceof FavoritesError &&
                failure.code === 'identity_conflict'
            )
                local.favoriteNotice.setError(failure.message);
            else
                local.favoriteNotice.setError(
                    'The shared favorite could not be changed.',
                    () => {
                        if (
                            ownsLibrary(repo.data, start) &&
                            ownsSource(repo.data, source)
                        )
                            void edit(item, member);
                    },
                    'Retry saving shared favorite'
                );
        }
        return true;
    }

    async function setShared(shared: boolean, upload = false) {
        const start = repo.data;
        const server = serverFor(start, connection, repo);
        if (!server || (start.favoritesMode === 'shared') === shared) return;
        const job = lane.current.start();
        running.current = job;
        setBusy(true);
        setError('');
        setStatus('');
        const consent = shared ? createRandomId() : '';
        try {
            if (shared) await server.verify(job.signal);
            await repo.update((current) =>
                lane.current.owns(job) && ownsLibrary(current, start)
                    ? setFavoriteConsent(current, shared, consent)
                    : current
            );
        } catch (failure) {
            if (lane.current.owns(job))
                setError(
                    failure instanceof FavoritesError
                        ? failure.message
                        : 'Shared favorites settings could not be saved.'
                );
        } finally {
            if (running.current === job) {
                running.current = undefined;
                setBusy(false);
            }
        }
        if (
            shared &&
            lane.current.owns(job) &&
            repo.data.favoritesConsent === consent
        )
            await run(upload);
    }

    const refresh = useRef<() => void>(() => undefined);
    refresh.current = () => {
        if (document.visibilityState !== 'hidden') void run();
    };
    useEffect(() => {
        if (!ready || data.favoritesMode !== 'shared' || !data.library) return;
        const visible = () => refresh.current();
        const timer = setInterval(visible, 60000);
        document.addEventListener('visibilitychange', visible);
        visible();
        return () => {
            clearInterval(timer);
            document.removeEventListener('visibilitychange', visible);
        };
    }, [
        ready,
        data.favoritesMode,
        data.library?.instanceId,
        data.library?.url,
        data.library?.token,
    ]);
    useEffect(() => {
        if (playing || !data.library) lane.current.cancel();
    }, [playing, data.library?.instanceId]);
    useEffect(() => () => lane.current.cancel(), []);

    const visible = useMemo(() => favoriteItems(data), [data]);
    const counts = sharedFavoriteCounts(data);
    const favoritesSync = {
        busy,
        status,
        error,
        mode: data.favoritesMode,
        shareableCount: counts.shareable,
        counts,
        conflicts: favoriteDecisions(data),
        resolveConflict: async (key: string, choice: boolean | 'remove') => {
            try {
                const start = repo.data;
                const server = serverFor(start, connection, repo);
                await applyFavoriteChoice(repo, server, start, key, choice);
                void run();
            } catch (failure) {
                setError(
                    failure instanceof FavoritesError
                        ? failure.message
                        : 'The favorite choice could not be saved.'
                );
            }
        },
        setShared,
        uploadLocal: () => run(true, true),
        sync: () => run(false, true),
    };
    const edit = useFavoriteSelection(repo, provider, local, toggle);
    return {
        favoritesSync,
        favorite: (item: Media) => edit(item),
        removeFavorite: (item: Media) => edit(item, false),
        isFavorite: (item: Media) => isFavoriteIn(visible, item, data.sources),
        favoriteItems: () => visible,
    };
}
