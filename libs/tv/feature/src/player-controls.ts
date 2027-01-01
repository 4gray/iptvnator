import { useEffect, useRef, useState } from 'preact/hooks';
import { isBackKey } from '@iptvnator/tv/util';
import { backspaceEdits } from '@iptvnator/tv/ui';
/** Pending actions and playback errors keep the controls active. */
export const playerNeedsAttention = (
    tv: {
        error: string;
        replayPending: boolean;
    },
    vod: { activating: boolean },
    sourceActions: { pending: boolean },
    seriesDetails: { busy: boolean }
) =>
    vod.activating ||
    sourceActions.pending ||
    seriesDetails.busy ||
    tv.replayPending ||
    !!tv.error;

/** Controls reappear on remote/pointer input; Back first hides visible controls. */
export function usePlayerControls(
    fullscreen: boolean,
    paused: boolean,
    requiresAttention = false,
    verifiedPicture = false
) {
    const [visible, setVisible] = useState(true);
    const visibleRef = useRef(true);
    // Read at key time: effects run after paint, later than a pending state shows.
    const attention = useRef(requiresAttention);
    attention.current = requiresAttention;
    const dismissed = useRef(false);
    const dismissedControl = useRef<HTMLElement | null>(null);
    const timer = useRef<ReturnType<typeof setTimeout>>();
    const interacted = useRef(false);
    const show = (delay: number) => {
        dismissed.current = false;
        dismissedControl.current = null;
        visibleRef.current = true;
        setVisible(true);
        clearTimeout(timer.current);
        if (fullscreen && !paused && !attention.current)
            timer.current = setTimeout(() => {
                if (!attention.current) hide(false);
            }, delay);
    };
    const reveal = () => show(5000);
    const hide = (dismissFocus: boolean) => {
        clearTimeout(timer.current);
        visibleRef.current = false;
        const focused = document.activeElement as HTMLElement | null;
        if (dismissFocus) {
            dismissedControl.current = focused?.closest('.player-controls')
                ? focused
                : null;
            dismissedControl.current?.blur();
        }
        setVisible(false);
    };
    useEffect(() => {
        if (!fullscreen) interacted.current = false;
        if (!fullscreen || !dismissed.current)
            show(verifiedPicture && !interacted.current ? 900 : 5000);
        return () => clearTimeout(timer.current);
    }, [fullscreen, paused, verifiedPicture, requiresAttention]);
    useEffect(() => {
        if (!fullscreen) return;
        const key = (event: KeyboardEvent) => {
            interacted.current = true;
            if (isBackKey(event)) {
                if (
                    visibleRef.current &&
                    !event.repeat &&
                    !attention.current &&
                    !backspaceEdits(event) &&
                    // A save notice stays visible over idle controls. Back must
                    // reach it without disabling the Live drawer's idle shortcut.
                    !document.querySelector(
                        '[data-tv-modal], [data-progress-save-notice]'
                    )
                ) {
                    event.preventDefault();
                    event.stopImmediatePropagation();
                    dismissed.current = true;
                    hide(true);
                }
                return;
            }
            const dormant =
                event.key === 'Enter'
                    ? document.querySelector(
                          '.native-player.fullscreen .player-controls.dormant:not([hidden])'
                      )
                    : null;
            if (dormant && !document.querySelector('[data-tv-modal]')) {
                event.preventDefault();
                event.stopPropagation();
                // Dormant controls remain in layout (opacity only), so restore
                // focus now, before another OK can arrive. This key only reveals.
                if (dismissed.current) {
                    const target = dismissedControl.current;
                    if (
                        target &&
                        dormant.contains(target) &&
                        !target.matches(':disabled,[data-tv-pointer-only]') &&
                        !target.closest('[hidden]') &&
                        target.offsetWidth &&
                        target.offsetHeight
                    )
                        target.focus();
                    if (!dormant.contains(document.activeElement))
                        dormant
                            .querySelector<HTMLElement>(
                                '[data-focus="player-toggle"]'
                            )
                            ?.focus();
                }
            }
            reveal();
        };
        document.addEventListener('keydown', key, true);
        const pointer = (event: MouseEvent) => {
            if (event.movementX || event.movementY) {
                interacted.current = true;
                reveal();
            }
        };
        document.addEventListener('mousemove', pointer);
        return () => {
            document.removeEventListener('keydown', key, true);
            document.removeEventListener('mousemove', pointer);
        };
    }, [fullscreen, paused]);
    return { visible, reveal };
}
