import { computed, inject, Injectable, signal } from '@angular/core';
import { StalkerItvCacheService } from '@iptvnator/portal/stalker/data-access';
import { ParentalLockService, PlaylistsService } from '@iptvnator/services';
import type { Playlist } from '@iptvnator/shared/interfaces';
import { firstValueFrom } from 'rxjs';
import type { EditorCatalog } from './channel-editor-catalog.model';
import { M3uEditorCatalogLoader } from './m3u-editor-catalog';
import { StalkerEditorCatalogLoader } from './stalker-editor-catalog';
import { XtreamEditorCatalogLoader } from './xtream-editor-catalog';

/** Loads the live channels of any source type into one shape. */
@Injectable({ providedIn: 'root' })
export class ChannelEditorCatalogService {
    private readonly locks = inject(ParentalLockService);
    private readonly m3u = inject(M3uEditorCatalogLoader);
    private readonly playlists = inject(PlaylistsService);
    private readonly stalker = inject(StalkerEditorCatalogLoader);
    private readonly xtream = inject(XtreamEditorCatalogLoader);
    private readonly portalChannels = inject(StalkerItvCacheService);
    private readonly portal = signal<Playlist | undefined>(undefined);

    /** How far a portal is with sending its channels. */
    readonly progress = computed(() =>
        this.portalChannels.progressOf(this.portal())
    );

    async load(sourceId: string, signal: AbortSignal): Promise<EditorCatalog> {
        // Locked categories are left out only once the locks are known.
        await this.locks.initialize();
        const playlist = await firstValueFrom(
            this.playlists.getPlaylistById(sourceId)
        );
        signal.throwIfAborted();
        if (!playlist) throw new Error('Source unavailable');
        this.portal.set(playlist.macAddress ? playlist : undefined);
        if (playlist.macAddress) return this.stalker.load(playlist, signal);
        if (playlist.serverUrl) return this.xtream.load(playlist, signal);
        return this.m3u.load(playlist);
    }
}
