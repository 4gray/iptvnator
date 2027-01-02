import { useRef } from 'preact/hooks';
import { useFavoritesSync } from './use-favorites-sync';
import { useServerHistory } from './use-server-history';
import { useServerActivity } from './use-server-activity';
import type { useUserData } from './user-data';
import type { PlayerSaveScope } from '@iptvnator/tv/data-access';
import type { Media } from '@iptvnator/tv/util';
import { resumeSeconds } from '@iptvnator/tv/util';

export function useTvSharing(
    user: ReturnType<typeof useUserData>,
    playing: boolean,
    home = true
) {
    const activitySync = useServerActivity(user, playing);
    const backgroundReady = useHomeBackgroundReady(
        activitySync.initialResumeReady,
        home
    );
    const favoritesSync = useFavoritesSync(user, playing, backgroundReady);
    const historySync = useServerHistory(user, playing, backgroundReady);
    return {
        favoritesSync,
        activitySync,
        historySync,
        backgroundReady,
        playback: (item: Media, local: PlayerSaveScope) =>
            activitySync.playback(item, historySync.playback(item, local)),
        data: activitySync.data,
        resume: (id: string) =>
            resumeSeconds(
                activitySync.projection(user.repo.current!.data).positions[id]
            ),
        ...favoritesSync.bindings,
    };
}

/** Explicit navigation releases background work for this view permanently. */
export function useHomeBackgroundReady(
    initialResumeReady: boolean,
    home: boolean
) {
    const background = useRef(false);
    background.current ||= !home || initialResumeReady;
    return background.current;
}
