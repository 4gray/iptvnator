/**
 * Tells the frame-copy helper whether anything displays its frames.
 *
 * The frame pump copies on requestAnimationFrame, which Chromium stops for a
 * hidden, minimized or fully occluded window. The helper cannot see that, so
 * without this report it keeps rendering, reading back and publishing every
 * frame that nobody reads.
 */
import { ipcRenderer } from 'electron';
import { EMBEDDED_MPV_SET_FRAME_VISIBLE } from '@iptvnator/shared/interfaces';

/** Set to `off` in localStorage to keep the helper rendering while hidden. */
export const EMBEDDED_MPV_HIDDEN_RENDER_PAUSE_KILL_SWITCH_KEY =
    'embedded-mpv:hidden-render-pause';

const sessions = new Set<string>();
let listening = false;

function pauseEnabled(): boolean {
    try {
        return (
            globalThis.localStorage?.getItem(
                EMBEDDED_MPV_HIDDEN_RENDER_PAUSE_KILL_SWITCH_KEY
            ) !== 'off'
        );
    } catch {
        return true;
    }
}

function report(sessionId: string): void {
    const visible = !pauseEnabled() || document.visibilityState !== 'hidden';
    // The session may end between the event and the call; nothing to recover.
    void Promise.resolve(
        ipcRenderer.invoke(EMBEDDED_MPV_SET_FRAME_VISIBLE, sessionId, visible)
    ).catch(() => undefined);
}

/** Reports the current state now and on every later visibility change. */
export function trackFrameVisibility(sessionId: string): void {
    sessions.add(sessionId);
    if (!listening) {
        listening = true;
        document.addEventListener('visibilitychange', () => {
            for (const id of sessions) report(id);
        });
    }
    report(sessionId);
}

export function untrackFrameVisibility(sessionId: string): void {
    sessions.delete(sessionId);
}
