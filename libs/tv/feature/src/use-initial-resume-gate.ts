import { useEffect, useState } from 'preact/hooks';
import { tvStorageKey } from '@iptvnator/tv/util';
import { tvLibraryReadOptimizations } from '@iptvnator/tv/data-access';

const RESUME_PRIORITY_KILL_SWITCH = 'iptvnator.tv.disableInitialResumePriority';
function resumePriorityEnabled() {
    try {
        return (
            window.localStorage.getItem(
                tvStorageKey(RESUME_PRIORITY_KILL_SWITCH)
            ) !== '1'
        );
    } catch {
        return true;
    }
}

/** Only the first selected view's actual compact read gets presentation priority.
 * If the server is slow/unavailable, release Home and start normal activity sync.
 * A completed view never becomes a startup overlay again. */
export const INITIAL_RESUME_FALLBACK_MS = 2000;
export function useInitialResumeGate(
    eligible: boolean,
    settled: boolean,
    signal: AbortSignal
) {
    const [released, release] = useState(false);
    const ready =
        released ||
        !eligible ||
        settled ||
        signal.aborted ||
        !resumePriorityEnabled() ||
        !tvLibraryReadOptimizations();
    useEffect(() => {
        if (ready) {
            release(true);
            return;
        }
        const retire = () => release(true);
        const timer = setTimeout(retire, INITIAL_RESUME_FALLBACK_MS);
        signal.addEventListener('abort', retire);
        return () => {
            clearTimeout(timer);
            signal.removeEventListener('abort', retire);
        };
    }, [ready, signal]);
    return ready;
}
