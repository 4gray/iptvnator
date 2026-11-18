import { useEffect, useRef, useState } from 'preact/hooks';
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
    recordProgress,
    setWatchState,
    type WatchAction,
    UserData,
    Media,
} from '@iptvnator/tv/util';
/** Persisted state is published only after its transaction commits. */
export function useUserData(
    video: { current: HTMLVideoElement | null },
    report: (message: string) => void,
    tick: () => void,
    saveFailure: (message: string, retry: () => Promise<void>) => void,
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
    const callbacks = useRef({ report, tick, saveFailure });
    callbacks.current = { report, tick, saveFailure };
    if (!repo.current)
        repo.current = new UserDataRepository(storage.current, setData);
    const update = (change: (d: UserData) => UserData) =>
        repo.current!.update(change);
    const saveWatch = (item: Media, action: WatchAction, start: UserData) =>
        update((d) => {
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
            (p) => update((d) => recordProgress(d, p)),
            (message) => callbacks.current.report(message),
            () => callbacks.current.tick(),
            (message, retry) => callbacks.current.saveFailure(message, retry),
            (item) => liveChannels.current.confirm(item, repo.current!.data)
        );
        return () => {
            player.current?.dispose();
            removeScreensaver();
            storage.current.close();
        };
    }, []);
    async function favorite(item: Media, member?: boolean) {
        let desired = member;
        try {
            await update((d) => {
                const result = editLocalFavorite(d, item, desired);
                desired = result.member;
                return result.data;
            });
            favoriteNotice.clearError('Retry saving favorite');
        } catch {
            favoriteNotice.setError(
                'Favorite was not saved. Free TV storage and retry.',
                () => void favorite(item, desired),
                'Retry saving favorite'
            );
        }
    }
    return {
        data,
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
