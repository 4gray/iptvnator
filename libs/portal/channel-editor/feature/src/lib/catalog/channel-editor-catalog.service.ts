import { computed, inject, Injectable, Injector, signal } from '@angular/core';
import { StalkerItvCacheService } from '@iptvnator/portal/stalker/data-access';
import { ParentalLockService, PlaylistsService } from '@iptvnator/services';
import { linkedCategorySelection } from '@iptvnator/services/category-selection';
import { capturePersonalScopeGuard } from '@iptvnator/services/profiles/active-scope';
import { compileCategorySelection } from '@iptvnator/shared/interfaces/category-selection';
import type { Playlist } from '@iptvnator/shared/interfaces';
import { firstValueFrom } from 'rxjs';
import type { EditorCatalog } from './channel-editor-catalog.model';
import { M3uEditorCatalogLoader } from './m3u-editor-catalog';
import { StalkerEditorCatalogLoader } from './stalker-editor-catalog';
import { XtreamEditorCatalogLoader } from './xtream-editor-catalog';

/** Loads the live channels of any source type into one shape. */
@Injectable({ providedIn: 'root' })
export class ChannelEditorCatalogService {
    private readonly injector = inject(Injector);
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
        const requireScope = capturePersonalScopeGuard();
        // Locked categories are left out only once the locks are known.
        await this.locks.initialize();
        const playlist = await firstValueFrom(
            this.playlists.getPlaylistById(sourceId)
        );
        signal.throwIfAborted();
        if (!playlist) throw new Error('Source unavailable');
        this.portal.set(playlist.macAddress ? playlist : undefined);
        if (playlist.macAddress) return this.stalker.load(playlist, signal);
        requireScope();
        const selection = await linkedCategorySelection(this.injector, {
            sourceId,
            provider: playlist.serverUrl ? 'xtream' : 'm3u',
            section: 'live',
        });
        signal.throwIfAborted();
        requireScope();
        const enabled = selection && compileCategorySelection(selection);
        const catalog = playlist.serverUrl
            ? await this.xtream.load(playlist, signal, enabled)
            : this.m3u.load(playlist, enabled);
        requireScope();
        return catalog;
    }
}
