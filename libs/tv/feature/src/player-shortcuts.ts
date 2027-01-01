import { useEffect, useRef } from 'preact/hooks';
import { focusKey, restoreFocus } from '@iptvnator/tv/ui';

/**
 * Remote shortcuts of the fullscreen player, without picking a button first.
 * OK with the controls dormant pauses and shows them. Left/Right skip 10
 * seconds while dormant, or with focus on Play/Pause or Skip intro; elsewhere
 * the arrows keep moving focus.
 */
export function usePlayerShortcuts(state: {
    enabled: boolean;
    seekable: boolean;
    controlsVisible: boolean;
    reveal: () => void;
    toggle: () => void;
    seek: (delta: number) => void;
}) {
    const latest = useRef(state);
    latest.current = state;
    useEffect(() => {
        const keydown = (event: KeyboardEvent) => {
            const s = latest.current;
            const ok = event.key === 'Enter';
            const left = event.key === 'ArrowLeft';
            if (!s.enabled) return;
            if (!ok && (!s.seekable || (!left && event.key !== 'ArrowRight')))
                return;
            const focused = focusKey();
            // Skip intro and Up next stay on screen while dormant: OK is theirs.
            const theirs = ok
                ? s.controlsVisible ||
                  focused === 'player-skip-intro' ||
                  focused === 'player-up-next'
                : s.controlsVisible &&
                  focused !== 'player-toggle' &&
                  focused !== 'player-skip-intro';
            if (theirs) return;
            event.preventDefault();
            event.stopImmediatePropagation();
            if (ok) s.toggle();
            else s.seek(left ? -10 : 10);
            s.reveal();
            // So the next press, with the controls now showing, acts on it.
            restoreFocus('player-toggle');
        };
        // Window capture runs before focus movement and the dormant controls.
        window.addEventListener('keydown', keydown, true);
        return () => window.removeEventListener('keydown', keydown, true);
    }, []);
}
