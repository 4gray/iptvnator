import { type Signal, computed, inject } from '@angular/core';
import { PlayerFillWindow } from './player-fill-window';

/**
 * The shared controls' view of {@link PlayerFillWindow}. Without a host that
 * provides it, nothing is offered and the key stays free.
 */
export function injectControlsFillWindow(deps: {
    isFullscreen: Signal<boolean>;
    reveal: () => void;
}) {
    const host = inject(PlayerFillWindow, { optional: true });
    const active = computed(() => host?.active() ?? false);
    return {
        active,
        /** Fullscreen has its own exit; the two never apply together. */
        available: computed(
            () => (host?.available ?? false) && !deps.isFullscreen()
        ),
        /** Fullscreen or filling the window: the page's header is covered. */
        coversPage: computed(() => deps.isFullscreen() || active()),
        toggle(): boolean {
            if (!this.available()) return false;
            deps.reveal();
            host?.toggle();
            return true;
        },
        exit: (): boolean => host?.exit() ?? false,
    };
}
