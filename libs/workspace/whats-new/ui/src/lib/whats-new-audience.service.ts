import { computed, inject, Injectable } from '@angular/core';
import { Store } from '@ngrx/store';
import { selectAllPlaylistsMeta } from '@iptvnator/m3u-state';
import { RuntimeCapabilitiesService } from '@iptvnator/services';
import { isXtreamAccountPlaylist } from '@iptvnator/shared/interfaces';
import type { WhatsNewAudience } from './whats-new.util';

/** What is known on this device about who reads the cards. Nothing is sent. */
@Injectable({ providedIn: 'root' })
export class WhatsNewAudienceService {
    private readonly runtime = inject(RuntimeCapabilitiesService);
    private readonly playlists = inject(Store).selectSignal(
        selectAllPlaylistsMeta
    );

    readonly audience = computed<WhatsNewAudience>(() => ({
        desktop: this.runtime.isElectron,
        hasXtream: this.playlists().some(isXtreamAccountPlaylist),
    }));
}
