import { useEffect, useRef, useState } from 'preact/hooks';
import { scrubTarget } from '@iptvnator/tv/util';

const COMMIT_DELAY_MS = 700;
const HOLD_GAP_MS = 400;

/**
 * Moves a preview position with the arrows and seeks once, when the viewer
 * stops or presses OK. A native TV seek can take seconds, so one per key
 * press would stall playback.
 */
export function useSeekScrub(
    position: number,
    duration: number,
    seekTo: (seconds: number) => void
) {
    const [preview, setPreview] = useState<number>();
    const state = useRef<{
        target?: number;
        presses: number;
        last: number;
        direction: number;
        timer?: ReturnType<typeof setTimeout>;
    }>({ presses: 0, last: 0, direction: 0 });
    const seek = useRef(seekTo);
    seek.current = seekTo;
    const cancel = () => {
        clearTimeout(state.current.timer);
        state.current.target = undefined;
        state.current.presses = 0;
        setPreview(undefined);
    };
    const commit = () => {
        const { target } = state.current;
        cancel();
        if (target !== undefined) seek.current(target);
        return target !== undefined;
    };
    useEffect(() => () => clearTimeout(state.current.timer), []);
    const move = (direction: 1 | -1) => {
        if (!duration) return;
        const s = state.current;
        const now = Date.now();
        s.presses =
            direction === s.direction && now - s.last < HOLD_GAP_MS
                ? s.presses + 1
                : 1;
        s.last = now;
        s.direction = direction;
        s.target = scrubTarget(
            s.target ?? position,
            direction,
            s.presses,
            duration
        );
        setPreview(s.target);
        clearTimeout(s.timer);
        s.timer = setTimeout(commit, COMMIT_DELAY_MS);
    };
    return { preview, move, commit, cancel };
}
