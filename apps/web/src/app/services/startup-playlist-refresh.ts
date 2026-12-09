import type { Injector } from '@angular/core';
import { NotificationService } from '@iptvnator/services/notifications';
import { DataService, RuntimeCapabilitiesService } from '@iptvnator/services';
import {
    AUTO_UPDATE_PLAYLISTS,
    type PlaylistMeta,
} from '@iptvnator/shared/interfaces';

export async function refreshStartupPlaylists(
    injector: Injector,
    playlists: readonly PlaylistMeta[]
): Promise<void> {
    const optedIn = playlists.filter(
        (playlist) => playlist.autoRefresh === true
    );
    const m3u = optedIn.filter((playlist) => !playlist.serverUrl);
    if (m3u.length) {
        injector.get(DataService).sendIpcEvent(AUTO_UPDATE_PLAYLISTS, m3u);
    }
    if (!injector.get(RuntimeCapabilitiesService).supportsXtreamStartupRefresh)
        return;

    const portalSources = optedIn.filter((playlist) => playlist.serverUrl);
    if (!portalSources.length) return;
    try {
        const { refreshXtreamPlaylistsOnStartup } =
            await import('./xtream-startup-refresh');
        await refreshXtreamPlaylistsOnStartup(injector, portalSources);
    } catch {
        injector
            .get(NotificationService)
            .error('HOME.PLAYLISTS.XTREAM_STARTUP_REFRESH_FAILED');
    }
}
