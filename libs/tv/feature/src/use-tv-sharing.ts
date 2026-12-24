import { useFavoritesSync } from './use-favorites-sync';
import { useServerActivity } from './use-server-activity';
import type { useUserData } from './user-data';
import { resumeSeconds } from '@iptvnator/tv/util';

export function useTvSharing(
    user: ReturnType<typeof useUserData>,
    playing: boolean
) {
    const favoritesSync = useFavoritesSync(user, playing);
    const activitySync = useServerActivity(user, playing);
    return {
        favoritesSync,
        activitySync,
        data: activitySync.data,
        resume: (id: string) =>
            resumeSeconds(
                activitySync.projection(user.repo.current!.data).positions[id]
            ),
        ...favoritesSync.bindings,
    };
}
