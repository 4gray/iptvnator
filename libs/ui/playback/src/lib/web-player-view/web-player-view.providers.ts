import type { Provider, Signal } from '@angular/core';
import { ANDROID_EXTERNAL_ACTION } from '../player-controls/android-external-action';
import { WEB_PLAYER_SHARED_CONTROLS } from '../player-controls';
import {
    WEB_PLAYER_EMBEDDED_MPV_MOVE,
    type WebPlayerEmbeddedMpvMove,
} from './web-player-embedded-mpv-move';
import { resolveWebPlayerSharedControls } from './web-player-shared-controls';

/** What the view's providers read from the mounted view. */
export interface WebPlayerViewProviderHost {
    readonly androidExternalAvailable: Signal<boolean>;
    readonly embeddedMpvMove: WebPlayerEmbeddedMpvMove;
    openAndroidExternal(): void;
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
            provide: ANDROID_EXTERNAL_ACTION,
            useFactory: () => {
                const view = host();
                return {
                    available: view.androidExternalAvailable,
                    open: () => view.openAndroidExternal(),
                };
            },
        },
        {
            provide: WEB_PLAYER_SHARED_CONTROLS,
            useFactory: resolveWebPlayerSharedControls,
        },
        {
            provide: WEB_PLAYER_EMBEDDED_MPV_MOVE,
            useFactory: () => host().embeddedMpvMove,
        },
    ];
}
