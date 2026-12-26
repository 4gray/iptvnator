import { effect, inject } from '@angular/core';
import { PlayerVideoFitStore } from '@iptvnator/services/player-video-fit';
import { PlayerPictureStore } from '@iptvnator/services/player-picture';
import { WebVideoControlsAdapter } from './web-video-controls.adapter';
import { WEB_PLAYER_SHARED_CONTROLS } from './web-player-controls.flag';
import { LIVE_SUBTITLE_HOST } from '../live-subtitles/live-subtitle-host';
import { LiveSubtitlesService } from '../live-subtitles/live-subtitles.service';

/**
 * Injects the host's controls adapter and, with the shared controls on,
 * connects it to the app-wide picture store so its `<video>` filter follows
 * the store. The legacy vendor chrome has no picture UI, so it gets no
 * filter either. Call from the host component's injection context.
 */
export function injectWebVideoControls(): WebVideoControlsAdapter {
    const adapter = inject(WebVideoControlsAdapter);
    if (!inject(WEB_PLAYER_SHARED_CONTROLS)) {
        return adapter;
    }
    adapter.videoFit.connect(inject(PlayerVideoFitStore));
    const store = inject(PlayerPictureStore);
    adapter.setPictureSource(store);
    effect(() => adapter.applyPicture(store.values()));
    adapter.liveSubtitles.setPort(
        inject(LiveSubtitlesService),
        inject(LIVE_SUBTITLE_HOST, { optional: true })
    );
    return adapter;
}
