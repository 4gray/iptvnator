import { useFavoritesSync } from './use-favorites-sync';
import { useServerHistory } from './use-server-history';
import { useServerActivity } from './use-server-activity';
import type { useUserData } from './user-data';
import type { PlayerSaveScope } from '@iptvnator/tv/data-access';
import type { Media } from '@iptvnator/tv/util';
import { resumeSeconds } from '@iptvnator/tv/util';

export function useTvSharing(
    user: ReturnType<typeof useUserData>,
    playing: boolean
) {
    const favoritesSync = useFavoritesSync(user, playing);
    const activitySync = useServerActivity(user, playing);
    const historySync = useServerHistory(user, playing);
    return {
        favoritesSync,
        activitySync,
        historySync,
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
