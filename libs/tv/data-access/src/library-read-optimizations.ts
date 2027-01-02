import { tvStorageKey } from '@iptvnator/tv/util';
const TV_LIBRARY_READS_KILL_SWITCH =
    'iptvnator.tv.disableLibraryReadOptimizations';

/** Keep the original account checks and view-local artwork when rolling back. */
export function tvLibraryReadOptimizations(): boolean {
    try {
        return (
            typeof window === 'undefined' ||
            window.localStorage.getItem(
                tvStorageKey(TV_LIBRARY_READS_KILL_SWITCH)
            ) !== '1'
        );
    } catch {
        return true;
    }
}
