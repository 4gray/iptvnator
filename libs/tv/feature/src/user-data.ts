import { useEffect, useRef, useState } from 'preact/hooks';
import { useProgressSaveNotice } from './use-notice';
import { installTvScreensaver } from '@iptvnator/tv/ui';
import {
    NativePlayer,
    editLocalFavorite,
    FavoritesError,
    hasRetiredViewingSource,
    scopeFavoriteSelection,
    UserDataRepository,
    UserDataStorage,
} from '@iptvnator/tv/data-access';
import {
    ConfirmedLiveChannels,
    initialData,
    favoriteSourceContext,
    recordProgress,
    setWatchState,
    type WatchAction,
    UserData,
    Media,
} from '@iptvnator/tv/util';
import {
    favoriteSelectionIncarnation,
    staleFavoriteEdit,
} from './favorites-network';
/** Persisted state is published only after its transaction commits. */
export function useUserData(
    video: { current: HTMLVideoElement | null },
    report: (message: string) => void,
    tick: () => void,
    favoriteNotice: {
        setError: (message: string, retry?: () => void, label?: string) => void;
        clearError: (label: string) => void;
    }
) {
    const [data, setData] = useState(initialData);
    const [storageReady, setStorageReady] = useState(false);
    const [storageError, setStorageError] = useState('');
    const loading = useRef(false);
    const storage = useRef(new UserDataStorage());
    const repo = useRef<UserDataRepository>();
    const player = useRef<NativePlayer>();
    const liveChannels = useRef(new ConfirmedLiveChannels());
    const progressSaveNotice = useProgressSaveNotice();
    const callbacks = useRef({ report, tick, progressSaveNotice });
    callbacks.current = { report, tick, progressSaveNotice };
    if (!repo.current)
        repo.current = new UserDataRepository(storage.current, setData);
    const update = (change: (d: UserData) => UserData) =>
        repo.current!.update(change);
    async function updateProgress(
        itemId: string,
        change: (d: UserData) => UserData
    ) {
        await update(change);
        callbacks.current.progressSaveNotice.saved(
            repo.current?.data.positions[itemId]
        );
    }
    const saveWatch = (item: Media, action: WatchAction, start: UserData) =>
        updateProgress(item.id, (d) => {
            if (
                hasRetiredViewingSource(item, d, start) ||
                scopeFavoriteSelection(item, d).id !== item.id
            )
                throw new FavoritesError(
                    'The saved source is no longer current.',
                    'source_changed'
                );
            return setWatchState(d, item, action);
        });
    async function retryStorage() {
        if (loading.current || storageReady) return;
        loading.current = true;
        setStorageError('');
        try {
            await repo.current!.load();
            setStorageReady(true);
        } catch {
            setStorageError(
                'Saved TV data could not be read. Your data has not been replaced. Free storage if needed, then retry.'
            );
        } finally {
            loading.current = false;
        }
    }
    useEffect(() => {
        void retryStorage();
        const removeScreensaver = installTvScreensaver(video.current!);
        player.current = new NativePlayer(
            video.current!,
            (p) =>
                updateProgress(p.item.id, (d) =>
                    d.sources.some((source) => source.id === p.item.sourceId)
                        ? recordProgress(d, p)
                        : d
                ),
            (message) => callbacks.current.report(message),
            () => callbacks.current.tick(),
            (message, retry, progress) =>
                callbacks.current.progressSaveNotice.report(
                    message,
                    retry,
                    progress
                ),
            (item) => liveChannels.current.confirm(item, repo.current!.data)
        );
        return () => {
            player.current?.dispose();
            removeScreensaver();
            storage.current.close();
        };
    }, []);
    async function favorite(
        item: Media,
        member: boolean,
        start = repo.current!.data
    ) {
        try {
            await update((d) => {
                if (!member) return editLocalFavorite(d, item, false).data;
                if (hasRetiredViewingSource(item, d, start))
                    throw staleFavoriteEdit();
                const source = d.sources.find(({ id }) => id === item.sourceId);
                const incarnation = favoriteSelectionIncarnation(item);
                if (source?.libraryId) {
                    const current = favoriteSourceContext(d, source.libraryId);
                    if (
                        typeof incarnation === 'string' &&
                        current?.sourceIncarnation !== incarnation
                    )
                        throw staleFavoriteEdit();
                    if (
                        source.provider === 'm3u' &&
                        source.m3uItems &&
                        !source.m3uItems.some(
                            (row) => row.url === item.providerId
                        )
                    )
                        throw staleFavoriteEdit();
                }
                return editLocalFavorite(d, item, true).data;
            });
            favoriteNotice.clearError('Retry saving favorite');
        } catch (failure) {
            if (
                failure instanceof FavoritesError &&
                failure.code === 'stale_edit'
            ) {
                favoriteNotice.setError(failure.message);
                return;
            }
            favoriteNotice.setError(
                'Favorite was not saved. Free TV storage and retry.',
                () => void favorite(item, member, start),
                'Retry saving favorite'
            );
        }
    }
    return {
        data,
        progressSaveNotice,
        storageReady,
        storageError,
        retryStorage,
        repo,
        player,
        update,
        favorite,
        favoriteNotice,
        saveWatch,
        previousChannel: liveChannels.current.previous(data),
    };
}
