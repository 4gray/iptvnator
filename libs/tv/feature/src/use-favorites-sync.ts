import type { useUserData } from './user-data';
import { useFavoriteToggle } from './use-favorite-toggle';
import { useFavoriteProjection } from './use-favorite-projection';
import { useNativeFavoriteView } from './use-native-favorite-view';
import { sharedFavoriteSetting } from './shared-favorite-setting';
import { runFavoriteRefresh } from './shared-favorite-sync-runner';
import {
    importLocalFavorites,
    libraryCredentialKey,
    resolveFavoriteConflict,
    FavoritesError,
    ServerFavorites,
    favoriteContextKey,
    favoritePersonalScope,
    sameFavoriteScope,
    sharedFavoriteCounts,
} from '@iptvnator/tv/data-access';
import { LatestRequest, type Source, type UserData } from '@iptvnator/tv/util';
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

function reportFavoriteRefresh(
    data: UserData,
    failed: boolean,
    readOnly: boolean,
    status: (message: string) => void,
    error: (message: string) => void
) {
    status(
        readOnly
            ? 'Read only - TV storage full'
            : failed
              ? 'Not synchronized'
              : `Synced · ${sharedFavoriteCounts(data).members} shared`
    );
    if (readOnly)
        error(
            failed
                ? 'Some server favorites could not be refreshed. TV storage is full; changes could not be saved.'
                : 'TV storage is full; server favorites are visible, but changes could not be saved.'
        );
    else if (failed)
        error(
            'Some shared favorites could not be refreshed. Retry when the source is available.'
        );
}
export function useFavoritesSync(
    user: ReturnType<typeof useUserData>,
    playing: boolean,
    automaticReady = true
) {
    const { data, update } = user;
    const ready = user.storageReady && automaticReady;
    const favoriteView = useNativeFavoriteView(user);
    const getData = favoriteView.current;
    const [busy, setBusy] = useState(false);
    const [status, setStatus] = useState('');
    const [error, setError] = useState('');
    const latest = useRef({ getData, playing, update: favoriteView.update });
    latest.current = { getData, playing, update: favoriteView.update };
    const lane = useRef(new LatestRequest());
    const running = useRef(false);
    const current = () => latest.current.getData();
    const owns = (start: UserData, signal: AbortSignal, source?: Source) =>
        user.ownsView() &&
        !signal.aborted &&
        sameFavoriteScope(current(), start, source);

    async function contextFor(
        server: ServerFavorites,
        start: UserData,
        source: Source,
        signal: AbortSignal,
        requireFresh = false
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
            if (
                cached &&
                cached.sourceId === context.sourceId &&
                cached.provider === context.provider &&
                cached.sourceIncarnation === context.sourceIncarnation
            )
                return context;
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
            } else if (cached && !requireFresh) return cached;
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
        const deliveryOnly =
            latest.current.playing && !!favoriteView.native() && !manual;
        if (latest.current.playing && !deliveryOnly) {
            if (manual)
                setError('Stop playback before refreshing shared favorites.');
            return;
        }
        const server = client(start);
        const job = lane.current.start();
        running.current = true;
        setBusy(true);
        setError('');
        try {
            const native = favoriteView.native();
            const outcome = await runFavoriteRefresh(
                {
                    server,
                    start,
                    signal: job.signal,
                    deliveryOnly,
                    current,
                    owns,
                    contextFor,
                    update: (change) => latest.current.update(change),
                },
                native
            );
            const { failed, readOnly } = outcome;
            if (owns(start, job.signal))
                reportFavoriteRefresh(
                    current(),
                    failed,
                    readOnly,
                    setStatus,
                    setError
                );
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

    const optimistic = useFavoriteToggle({
        user,
        projectionData: favoriteView.data,
        sendWhilePlaying: !!favoriteView.native(),
        latest,
        current,
        owns,
        setError,
        sync,
        contextFor: (start, source, signal) =>
            contextFor(client(start), start, source, signal),
    });
    const { toggle } = optimistic;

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

    const changeShared = sharedFavoriteSetting({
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
    async function setShared(shared: boolean, upload = false) {
        const previous = favoriteView.native();
        await changeShared(shared, upload);
        await previous?.revoke().catch(() => {
            if (user.ownsView())
                setError(
                    'Previous favorite sharing changes could not be retired.'
                );
        });
    }
    const refresh = useRef(() => void sync());
    refresh.current = () => {
        if (
            !running.current &&
            !latest.current.playing &&
            document.visibilityState !== 'hidden'
        )
            void sync();
    };
    const links = favoriteSourceLinks(data.sources);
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

    const projection = useFavoriteProjection(
        favoriteView.data,
        user.viewSignal
    );
    return {
        bindings: optimistic.bindings(projection.items),
        projectionEntries: favoriteView.data.sharedFavorites,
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

function favoriteSourceLinks(sources: Source[]) {
    return sources.map((s) => `${s.id}:${s.libraryId ?? ''}`).join('|');
}
