import type { useUserData } from './user-data';
import { useFavoriteProjection } from './use-favorite-projection';
import { sharedFavoriteSetting } from './shared-favorite-setting';
import {
    importLocalFavorites,
    libraryCredentialKey,
    resolveFavoriteConflict,
    FavoritesError,
    ServerFavorites,
    commitFavoriteResult,
    favoriteContextKey,
    favoritePersonalScope,
    isFavoriteItem,
    isSharedFavorite,
    loggedProviderGateway,
    mediaFavoriteReference,
    mergeFavoriteSource,
    pendingFavorites,
    queueFavorite,
    resolveFavoriteEntries,
    sameFavoriteScope,
    sharedFavoriteCounts,
} from '@iptvnator/tv/data-access';
import {
    LatestRequest,
    type Media,
    type Source,
    type UserData,
} from '@iptvnator/tv/util';
import { useEffect, useRef, useState } from 'preact/hooks';

function client(start: UserData) {
    return new ServerFavorites(
        start.library!.url,
        start.library!.token,
        start.library!.instanceId,
        favoritePersonalScope(start),
        start.library!.access
    );
}

export function useFavoritesSync(
    user: ReturnType<typeof useUserData>,
    playing: boolean
) {
    const { data, storageReady: ready, update, repo } = user;
    const getData = () => repo.current!.data;
    const [busy, setBusy] = useState(false);
    const [status, setStatus] = useState('');
    const [error, setError] = useState('');
    const latest = useRef({ getData, playing, update });
    latest.current = { getData, playing, update };
    const lane = useRef(new LatestRequest());
    const running = useRef(false);
    const pending = useRef(
        new Map<
            string,
            {
                start: UserData;
                source: Source;
                item: Media;
                member: boolean;
                signal: AbortSignal;
            }
        >()
    );
    const [, redrawPending] = useState(0);
    const pendingFor = (item: Media) => {
        const intent = pending.current.get(item.id);
        return intent &&
            intent.signal === user.viewSignal &&
            !intent.signal.aborted &&
            sameFavoriteScope(data, intent.start, intent.source)
            ? intent
            : undefined;
    };
    const current = () => latest.current.getData();
    const owns = (start: UserData, signal: AbortSignal, source?: Source) =>
        user.ownsView() &&
        !signal.aborted &&
        sameFavoriteScope(current(), start, source);

    async function contextFor(
        server: ServerFavorites,
        start: UserData,
        source: Source,
        signal: AbortSignal
    ) {
        if (!owns(start, signal, source)) throw new Error('Cancelled');
        const key = favoriteContextKey(
            start.library!.instanceId,
            source.libraryId!,
            favoritePersonalScope(start)
        );
        const cached = current().sharedFavoriteContexts[key];
        try {
            const context = await server.context(
                source.libraryId!,
                signal,
                source
            );
            if (!owns(start, signal, source)) throw new Error('Cancelled');
            await latest.current.update((d) =>
                owns(start, signal, source)
                    ? {
                          ...d,
                          sharedFavoriteContexts: {
                              ...d.sharedFavoriteContexts,
                              [key]: context,
                          },
                      }
                    : d
            );
            return context;
        } catch (failure) {
            if (!owns(start, signal, source)) throw failure;
            if (failure instanceof FavoritesError) {
                await latest.current.update((d) => {
                    if (!owns(start, signal, source)) return d;
                    const contexts = { ...d.sharedFavoriteContexts };
                    delete contexts[key];
                    return { ...d, sharedFavoriteContexts: contexts };
                });
            } else if (cached) return cached;
            throw failure;
        }
    }

    const canSync = (start: UserData) =>
        user.ownsView() &&
        start.favoritesMode === 'shared' &&
        !!start.library &&
        !running.current;
    async function sync(manual = false) {
        const start = current();
        if (!canSync(start)) return;
        if (latest.current.playing) {
            if (manual)
                setError('Stop playback before refreshing shared favorites.');
            return;
        }
        const server = client(start);
        const job = lane.current.start();
        running.current = true;
        setBusy(true);
        setError('');
        let failed = false;
        const verified = new Set<string>();
        try {
            // Revalidate all sources before any queued write can block discovery.
            for (const source of start.sources) {
                if (!source.libraryId || !owns(start, job.signal, source))
                    continue;
                try {
                    const context = await contextFor(
                        server,
                        start,
                        source,
                        job.signal
                    );
                    if (!owns(start, job.signal, source)) continue;
                    const entries = await server.listAll(
                        source.libraryId!,
                        job.signal
                    );
                    if (!owns(start, job.signal, source)) continue;
                    const media = await resolveFavoriteEntries(
                        source,
                        entries,
                        loggedProviderGateway(start, source),
                        job.signal,
                        current().favorites
                    );
                    await latest.current.update((d) =>
                        owns(start, job.signal, source)
                            ? mergeFavoriteSource(
                                  d,
                                  source,
                                  context,
                                  entries,
                                  media
                              )
                            : d
                    );
                    verified.add(source.libraryId);
                } catch {
                    failed = true;
                }
            }
            while (owns(start, job.signal)) {
                const next = pendingFavorites(current()).find(({ entry }) =>
                    verified.has(entry.address.sourceId)
                );
                if (!next) break;
                const head = next.entry.record.pending[0];
                const result = await server.apply(
                    head.address,
                    head.operation,
                    job.signal
                );
                await latest.current.update((d) =>
                    owns(start, job.signal)
                        ? commitFavoriteResult(
                              d,
                              next.key,
                              head.operation.operationId,
                              result
                          ).data
                        : d
                );
            }
            if (owns(start, job.signal)) {
                setStatus(
                    failed
                        ? 'Not synchronized'
                        : `Synced · ${sharedFavoriteCounts(current()).members} shared`
                );
                if (failed)
                    setError(
                        'Some shared favorites could not be refreshed. Retry when the source is available.'
                    );
            }
        } catch {
            if (owns(start, job.signal)) {
                setStatus('Not synchronized');
                setError('Shared favorites could not be synchronized.');
            }
        } finally {
            if (lane.current.owns(job)) {
                running.current = false;
                setBusy(false);
            }
        }
    }

    /** False delegates episodes/unlinked items and TV-only removals to local storage. */
    async function toggle(item: Media): Promise<boolean> {
        if (!user.ownsView()) return true;
        const start = current();
        const source = start.sources.find((s) => s.id === item.sourceId);
        if (
            start.favoritesMode !== 'shared' ||
            !start.library ||
            !source?.libraryId ||
            item.kind === 'episode'
        )
            return false;
        if (
            !isSharedFavorite(start, item) &&
            start.favorites.some((m) => m.id === item.id) &&
            isFavoriteItem(start, item)
        )
            return false;
        const abort = { signal: user.viewSignal };
        if (pendingFor(item)) return true;
        const intent = {
            start,
            source,
            item,
            member: !isFavoriteItem(start, item),
            signal: abort.signal,
        };
        pending.current.set(item.id, intent);
        redrawPending((n) => n + 1);
        try {
            const content = await mediaFavoriteReference(item, source);
            if (!content) return false;
            if (!owns(start, abort.signal, source)) return true;
            const context = await contextFor(
                client(start),
                start,
                source,
                abort.signal
            );
            await latest.current.update((d) =>
                owns(start, abort.signal, source)
                    ? queueFavorite(
                          d,
                          source,
                          item,
                          intent.member,
                          context,
                          content,
                          start.favoritesConsent,
                          d.favoritesDeviceId
                      ).data
                    : d
            );
            if (owns(start, abort.signal, source))
                user.favoriteNotice?.clearError('Retry saving favorite');
            if (!latest.current.playing) void sync();
        } catch {
            if (owns(start, abort.signal, source)) {
                setError('The shared favorite could not be changed.');
                user.favoriteNotice?.setError(
                    'Favorite was not saved. Please try again.',
                    undefined,
                    'Retry saving favorite'
                );
            }
        } finally {
            if (pending.current.get(item.id) === intent) {
                pending.current.delete(item.id);
                if (!abort.signal.aborted) redrawPending((n) => n + 1);
            }
        }
        return true;
    }

    async function uploadLocal(): Promise<number> {
        if (!user.ownsView()) return 0;
        const start = current();
        if (!start.library || start.favoritesMode !== 'shared') return 0;
        const server = client(start);
        const abort = { signal: user.viewSignal };
        try {
            const imported = await importLocalFavorites(
                start,
                current,
                latest.current.update,
                async (source) => {
                    const context = await contextFor(
                        server,
                        start,
                        source,
                        abort.signal
                    );
                    if (!owns(start, abort.signal, source))
                        throw new Error('Cancelled');
                    return {
                        context,
                        entries: await server.listAll(
                            source.libraryId!,
                            abort.signal
                        ),
                    };
                }
            );
            await sync();
            return imported;
        } catch {
            if (owns(start, abort.signal))
                setError(
                    'TV favorites could not be uploaded. Retry when the library is available.'
                );
            return 0;
        }
    }

    async function resolve(key: string, local: boolean) {
        if (!user.ownsView()) return;
        const start = current();
        try {
            await latest.current.update((d) =>
                sameFavoriteScope(d, start)
                    ? resolveFavoriteConflict(d, key, local)
                    : d
            );
            await sync();
        } catch {
            setError('The conflict choice could not be saved.');
        }
    }

    const setShared = sharedFavoriteSetting({
        owns: user.ownsView,
        named: user.namedProfile,
        current,
        update,
        upload: uploadLocal,
        sync,
        cancel: () => {
            lane.current.cancel();
            running.current = false;
            setBusy(false);
        },
        error: setError,
        status: setStatus,
    });
    const refresh = useRef(() => void sync());
    refresh.current = () => {
        if (
            !running.current &&
            !latest.current.playing &&
            document.visibilityState !== 'hidden'
        )
            void sync();
    };
    const links = data.sources
        .map((s) => `${s.id}:${s.libraryId ?? ''}`)
        .join('|');
    useEffect(() => {
        if (!ready || data.favoritesMode !== 'shared') return;
        refresh.current();
        const visible = () => refresh.current();
        const timer = setInterval(visible, 60000);
        document.addEventListener('visibilitychange', visible);
        const retire = () => lane.current.cancel();
        user.viewSignal.addEventListener('abort', retire);
        return () => {
            clearInterval(timer);
            document.removeEventListener('visibilitychange', visible);
            user.viewSignal.removeEventListener('abort', retire);
            lane.current.cancel();
            running.current = false;
            setBusy(false);
        };
    }, [
        ready,
        data.favoritesConsent,
        data.library?.instanceId,
        data.library?.url,
        libraryCredentialKey(data.library),
        links,
        playing,
    ]);

    const projection = useFavoriteProjection(data, user.viewSignal);
    return {
        bindings: {
            favorite: async (item: Media) => {
                if (!(await toggle(item))) await user.favorite(item);
            },
            isFavorite: (item: Media) =>
                pendingFor(item)?.member ?? isFavoriteItem(data, item),
            favoriteItems: () => {
                let items = projection.items();
                for (const intent of Array.from(pending.current.values())) {
                    if (pendingFor(intent.item) !== intent) continue;
                    if (!intent.member)
                        items = items.filter(
                            (item) => item.id !== intent.item.id
                        );
                    else if (!items.some((item) => item.id === intent.item.id))
                        items = [...items, intent.item];
                }
                return items;
            },
        },
        conflicts: projection.conflicts,
        resolve,
        busy,
        status,
        error,
        mode: data.favoritesMode,
        shareableCount: projection.shareableCount,
        counts: projection.counts,
        toggle,
        setShared,
        uploadLocal,
        sync: () => sync(true),
    };
}
