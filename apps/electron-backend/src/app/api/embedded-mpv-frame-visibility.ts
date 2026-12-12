/**
 * Tells an embedded MPV session whether anything displays its frames.
 *
 * Chromium reports a hidden, minimized or fully occluded window as
 * `document.visibilityState === 'hidden'`. Neither engine can see that on its
 * own: the frame-copy helper would keep rendering, reading back and
 * publishing frames that the paused pump never reads, and the native view
 * would keep drawing into a window nobody sees. Hidden sessions keep playing.
 */
import { ipcRenderer } from 'electron';
import { EMBEDDED_MPV_SET_FRAME_VISIBLE } from '@iptvnator/shared/interfaces';

/** Set to `off` in localStorage to keep the helper rendering while hidden. */
export const EMBEDDED_MPV_HIDDEN_RENDER_PAUSE_KILL_SWITCH_KEY =
    'embedded-mpv:hidden-render-pause';

/** Set to `off` to keep the native view drawing while hidden. */
export const EMBEDDED_MPV_NATIVE_HIDDEN_RENDER_PAUSE_KILL_SWITCH_KEY =
    'embedded-mpv:native-hidden-render-pause';

/** Session id → the kill-switch key that governs it. */
const sessions = new Map<string, string>();
let listening = false;

function pauseEnabled(killSwitchKey: string): boolean {
    try {
        return globalThis.localStorage?.getItem(killSwitchKey) !== 'off';
    } catch {
        return true;
    }
}

function report(sessionId: string): void {
    const killSwitchKey =
        sessions.get(sessionId) ??
        EMBEDDED_MPV_HIDDEN_RENDER_PAUSE_KILL_SWITCH_KEY;
    const visible =
        !pauseEnabled(killSwitchKey) || document.visibilityState !== 'hidden';
    // The session may end between the event and the call; nothing to recover.
    void Promise.resolve(
        ipcRenderer.invoke(EMBEDDED_MPV_SET_FRAME_VISIBLE, sessionId, visible)
    ).catch(() => undefined);
}

/**
 * Reports the current state now and on every later visibility change. A
 * frame-copy pump attaching later re-tracks the session under its own key.
 */
export function trackFrameVisibility(
    sessionId: string,
    killSwitchKey = EMBEDDED_MPV_HIDDEN_RENDER_PAUSE_KILL_SWITCH_KEY
): void {
    sessions.set(sessionId, killSwitchKey);
    if (!listening) {
        listening = true;
        document.addEventListener('visibilitychange', () => {
            for (const id of sessions.keys()) report(id);
        });
    }
    report(sessionId);
}

export function untrackFrameVisibility(sessionId: string): void {
    sessions.delete(sessionId);
}
