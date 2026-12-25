import { type Provider, type Signal, computed } from '@angular/core';
import type { ResolvedPortalPlayback } from '@iptvnator/shared/interfaces';
import { WEB_PLAYER_SHARED_CONTROLS } from '../player-controls';
import {
    ANDROID_PLAYBACK_ACTIONS,
    type AndroidPlaybackActions,
} from '../player-controls/android-playback-actions';
import {
    PLAYER_SERIES_KEY,
    playerSeriesKey,
} from '../player-controls/series-track-choice';
import { PlaybackRecoverySession } from './playback-recovery-session';
import {
    WEB_PLAYER_EMBEDDED_MPV_MOVE,
    type WebPlayerEmbeddedMpvMove,
} from './web-player-embedded-mpv-move';
import { resolveWebPlayerSharedControls } from './web-player-shared-controls';

/** What the view's providers read from the mounted view. */
export interface WebPlayerViewProviderHost {
    readonly androidMenu: AndroidPlaybackActions;
    readonly embeddedMpvMove: WebPlayerEmbeddedMpvMove;
    readonly resolvedPlayback: Signal<ResolvedPortalPlayback>;
}

/**
 * Providers `WebPlayerViewComponent` offers to the players in its template.
 * `host` resolves the view itself and must be called in an injection
 * context, so it runs inside each factory, never at declaration time.
 */
export function provideWebPlayerView(
    host: () => WebPlayerViewProviderHost
): Provider[] {
    return [
        {
            provide: ANDROID_PLAYBACK_ACTIONS,
            useFactory: () => host().androidMenu,
        },
        {
            provide: WEB_PLAYER_SHARED_CONTROLS,
            useFactory: resolveWebPlayerSharedControls,
        },
        PlaybackRecoverySession,
        {
            provide: PLAYER_SERIES_KEY,
            useFactory: () => {
                const view = host();
                return computed(() =>
                    playerSeriesKey(view.resolvedPlayback()?.contentInfo)
                );
            },
        },
        {
            provide: WEB_PLAYER_EMBEDDED_MPV_MOVE,
            useFactory: () => host().embeddedMpvMove,
        },
    ];
}
