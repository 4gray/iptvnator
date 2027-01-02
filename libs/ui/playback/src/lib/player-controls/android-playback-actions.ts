import {
    InjectionToken,
    effect,
    untracked,
    type Signal,
    type WritableSignal,
} from '@angular/core';

export interface AndroidPlaybackActions {
    readonly visible: Signal<boolean>;
    readonly pending: Signal<boolean>;
    readonly builtInStatus: Signal<'ready' | 'disabled' | 'unsupported'>;
    readonly externalStatus: Signal<
        'ready' | 'checking' | 'missing' | 'unsupported'
    >;
    readonly controlsVisible: WritableSignal<boolean>;
    readonly menuOpen: WritableSignal<boolean>;
    readonly engaged: WritableSignal<boolean>;
    /**
     * Bumped by a no-hover remote's activity on the menu button to reveal
     * the controls and re-arm the idle hide, without pinning them open via
     * `engaged` (focus rests on that button for the whole session on a TV).
     */
    readonly revealPulse: WritableSignal<number>;
    openBuiltIn(): void;
    openSettings(): void;
    openExternal(): void;
}

export const ANDROID_PLAYBACK_ACTIONS =
    new InjectionToken<AndroidPlaybackActions>(
        'Android Shell playback actions'
    );

export function bindAndroidPlaybackChrome(
    actions: AndroidPlaybackActions | null,
    visible: Signal<boolean>,
    reveal: () => void,
    scheduleHide: () => void
): void {
    if (!actions) return;
    effect(() => {
        const shown = visible();
        untracked(() => actions.controlsVisible.set(shown));
    });
    effect(() => {
        const engaged = actions.engaged() || actions.menuOpen();
        untracked(() => (engaged ? reveal() : scheduleHide()));
    });
    // A pulse from the menu button (no-hover remote) reveals the controls
    // and re-arms the idle hide, the same reveal-and-rearm the control bar
    // gives remote input, without the `engaged` pin that would never release.
    let seenPulse = untracked(() => actions.revealPulse());
    effect(() => {
        const pulse = actions.revealPulse();
        if (pulse === seenPulse) return;
        seenPulse = pulse;
        untracked(() => {
            reveal();
            scheduleHide();
        });
    });
}
