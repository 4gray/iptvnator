import { useEffect, useRef } from 'preact/hooks';
import { useProgressSaveNotice } from './use-notice';
import { installTvScreensaver, restoreFocus } from '@iptvnator/tv/ui';
import {
    installAvplay,
    NativePlayer,
    type TvActivityWriter,
} from '@iptvnator/tv/data-access';
import type { ProfileSession } from './profile-session';
import {
    ConfirmedLiveChannels,
    setWatchState,
    type WatchAction,
    UserData,
    Media,
    type Progress,
} from '@iptvnator/tv/util';
/** Persisted state is published only after its transaction commits. */
export function useUserData(
    session: ProfileSession,
    video: { current: HTMLVideoElement | null },
    report: (message: string) => void,
    tick: () => void,
    favoriteNotice: {
        setError: (message: string, retry?: () => void, label?: string) => void;
        clearError: (label: string) => void;
    },
    clearPlaybackNotice: () => void
) {
    const { data, repo, storageReady, view, named } = session;
    const { player, owns } = view;
    const liveChannels = useRef(new ConfirmedLiveChannels());
    const progressSaveNotice = useProgressSaveNotice(player.current?.item?.id);
    const activityWriter = useRef<TvActivityWriter>();
    const latest = { report, tick, progressSaveNotice, clearPlaybackNotice };
    const callbacks = useRef(latest);
    callbacks.current = latest;
    const update = view.update;
    async function updateProgress(
        itemId: string,
        change: (d: UserData) => UserData
    ) {
        await update(change);
        if (owns())
            callbacks.current.progressSaveNotice.saved(
                repo.current?.data.positions[itemId]
            );
    }
    const saveWatch = async (item: Media, action: WatchAction) => {
        const writer = activityWriter.current;
        await updateProgress(item.id, (d) => setWatchState(d, item, action));
        if (owns()) await writer?.command(item, action);
    };
    const playback = {
        owns,
        save: async (progress: Progress, afterLocal?: () => Promise<void>) => {
            await view.playback.save(progress, afterLocal);
            if (owns())
                callbacks.current.progressSaveNotice.saved(
                    repo.current?.data.positions[progress.item.id]
                );
        },
    };
    useEffect(() => {
        const removeAvplay = installAvplay(video.current!);
        const removeScreensaver = installTvScreensaver(video.current!);
        player.current = new NativePlayer(
            video.current!,
            playback.save,
            (message) => {
                if (owns()) callbacks.current.report(message);
            },
            () => callbacks.current.tick(),
            (message, retry, progress) =>
                owns() &&
                callbacks.current.progressSaveNotice.report(
                    message,
                    retry,
                    progress
                ),
            (item) => {
                if (!owns()) return;
                callbacks.current.clearPlaybackNotice();
                liveChannels.current.confirm(item, repo.current!.data.sources);
            }
        );
        return () => {
            player.current?.dispose();
            removeScreensaver();
            removeAvplay();
        };
    }, []);
    async function favorite(item: Media) {
        try {
            await update((d) => ({
                ...d,
                favorites: d.favorites.some((m) => m.id === item.id)
                    ? d.favorites.filter((m) => m.id !== item.id)
                    : [...d.favorites, item],
            }));
            if (owns()) favoriteNotice.clearError('Retry saving favorite');
        } catch {
            if (!owns()) return;
            favoriteNotice.setError(
                'Favorite was not saved. Free TV storage and retry.',
                () => void favorite(item),
                'Retry saving favorite'
            );
        }
    }
    async function watch(
        item: Media,
        action: WatchAction,
        returnFocus?: string
    ) {
        const retryLabel = 'Retry viewing status';
        try {
            await saveWatch(item, action);
            if (!owns()) return false;
            favoriteNotice.clearError(retryLabel);
            favoriteNotice.clearError('Retry start over');
            return true;
        } catch {
            if (!owns()) return false;
            favoriteNotice.setError(
                'Viewing status was not saved. Free TV storage and retry.',
                () =>
                    void watch(item, action, returnFocus).then((saved) => {
                        if (
                            saved &&
                            returnFocus &&
                            document.activeElement === document.body
                        )
                            restoreFocus(returnFocus, 'hero-resume');
                    }),
                retryLabel
            );
            return false;
        }
    }
    return {
        data,
        namedProfile: named,
        activityWriter,
        resumeSourceWarmup: session.resumeSourceWarmup,
        resumePrefetch: session.resumePrefetch,
        ownsView: owns,
        viewSignal: view.abort.signal,
        playback,
        progressSaveNotice,
        storageReady,
        repo,
        player,
        update,
        favorite,
        favoriteNotice,
        watch,
        saveWatch,
        previousChannel: liveChannels.current.previous(data.sources),
    };
}
