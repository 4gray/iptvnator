import { useEffect, useRef, useState } from 'preact/hooks';
import { isBackKey } from '@iptvnator/tv/util';
import { backspaceEdits } from '@iptvnator/tv/ui';
/** Controls reappear on remote/pointer input; Back first hides visible controls. */
export function usePlayerControls(
    fullscreen: boolean,
    paused: boolean,
    requiresAttention = false
) {
    const [visible, setVisible] = useState(true);
    const visibleRef = useRef(true);
    const dismissed = useRef(false);
    const timer = useRef<ReturnType<typeof setTimeout>>();
    const reveal = () => {
        dismissed.current = false;
        visibleRef.current = true;
        setVisible(true);
        clearTimeout(timer.current);
        if (fullscreen && !paused)
            timer.current = setTimeout(() => hide(false), 5000);
    };
    const hide = (dismissFocus: boolean) => {
        clearTimeout(timer.current);
        visibleRef.current = false;
        const focused = document.activeElement as HTMLElement | null;
        if (dismissFocus && focused?.closest('.player-controls'))
            focused.blur();
        setVisible(false);
    };
    useEffect(() => {
        if (!fullscreen || !dismissed.current) reveal();
        return () => clearTimeout(timer.current);
    }, [fullscreen, paused]);
    useEffect(() => {
        if (!fullscreen) return;
        const key = (event: KeyboardEvent) => {
            if (isBackKey(event)) {
                if (
                    visibleRef.current &&
                    !event.repeat &&
                    !requiresAttention &&
                    !backspaceEdits(event) &&
                    !document.querySelector('[data-tv-modal]')
                ) {
                    event.preventDefault();
                    event.stopImmediatePropagation();
                    dismissed.current = true;
                    hide(true);
                }
                return;
            }
            if (
                event.key === 'Enter' &&
                document.querySelector('.player-controls.dormant')
            ) {
                event.preventDefault();
                event.stopPropagation();
            }
            reveal();
        };
        document.addEventListener('keydown', key, true);
        const pointer = (event: MouseEvent) => {
            if (event.movementX || event.movementY) reveal();
        };
        document.addEventListener('mousemove', pointer);
        return () => {
            document.removeEventListener('keydown', key, true);
            document.removeEventListener('mousemove', pointer);
        };
    }, [fullscreen, paused, requiresAttention]);
    return { visible, reveal };
}
