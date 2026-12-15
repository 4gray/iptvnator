import type { Router } from '@angular/router';
import type { Store } from '@ngrx/store';
import { firstValueFrom } from 'rxjs';
import type { PlaylistsService } from '@iptvnator/services';
import { activePersonalScope } from '@iptvnator/services/profiles';
import { PlaylistActions } from '@iptvnator/m3u-state';
/** Refresh the active local projection after a durable change. */
export async function refreshFavoriteViews(
    playlists: PlaylistsService,
    router: Router,
    store: Store
) {
    const scope = activePersonalScope();
    store.dispatch(PlaylistActions.loadSharedPlaylists());
    const route = router.url;
    const encodedId = route.match(/\/workspace\/playlists\/([^/?]+)/)?.[1];
    if (encodedId) {
        const id = decodeURIComponent(encodedId);
        const playlist = await firstValueFrom(
            playlists.getProjectedPlaylist(id)
        );
        if (
            playlist?.playlist?.items &&
            activePersonalScope() === scope &&
            router.url === route
        )
            store.dispatch(
                PlaylistActions.hydrateSharedPlaylist({
                    playlist,
                    playlistId: id,
                })
            );
    }
    window.dispatchEvent(new Event('iptvnator-favorites-changed'));
}
