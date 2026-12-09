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
}
