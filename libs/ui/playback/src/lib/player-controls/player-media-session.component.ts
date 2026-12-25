import {
    ChangeDetectionStrategy,
    Component,
    DestroyRef,
    effect,
    inject,
    input,
    output,
    untracked,
} from '@angular/core';
import { ControlsMediaSession } from './controls-media-session';
import type {
    PlayerController,
    PlayerMediaTitle,
} from './player-controls.model';

/**
 * Renders nothing: it connects the shared controls to the operating
 * system's media session (media keys, the "now playing" card). See
 * `ControlsMediaSession`. Without the API (older browsers, TV shells) it
 * does nothing.
 */
@Component({
    selector: 'app-player-media-session',
    template: '',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PlayerMediaSessionComponent {
    readonly controller = input.required<PlayerController>();
    readonly mediaTitle = input<PlayerMediaTitle | null>(null);
    readonly previousRequested = output<void>();
    readonly nextRequested = output<void>();

    constructor() {
        const session =
            typeof navigator !== 'undefined' &&
            'mediaSession' in navigator &&
            typeof MediaMetadata !== 'undefined'
                ? navigator.mediaSession
                : null;
        if (!session) {
            return;
        }
        const mediaSession = new ControlsMediaSession({
            session,
            createMetadata: (init) => new MediaMetadata(init),
            commands: () => this.controller().commands,
            state: () => untracked(() => this.controller().state()),
            canSeek: () =>
                untracked(() => this.controller().capabilities().seek),
            previous: () => this.previousRequested.emit(),
            next: () => this.nextRequested.emit(),
        });
        effect(() => {
            // Re-run on every state, capability and title change.
            void this.controller().state();
            void this.controller().capabilities();
            const title = this.mediaTitle();
            untracked(() => mediaSession.sync(title));
        });
        inject(DestroyRef).onDestroy(() => mediaSession.release());
    }
}
