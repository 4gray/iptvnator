import { useRef } from 'preact/hooks';
import { restoreFocus } from '@iptvnator/tv/ui';
import type { Media } from '@iptvnator/tv/util';
import { navigationOrigin, type NavigationOrigin } from './use-route-history';

export interface FailedPlayback {
    item: Media;
    category: string;
    origin: NavigationOrigin;
}

/** Capture before asynchronous resolution; fullscreen hides the original scroll pane. */
export function usePlaybackOrigin() {
    const saved = useRef<NavigationOrigin>({ focus: '', scroll: 0 });
    return {
        get current() {
            return saved.current;
        },
        capture: navigationOrigin,
        at: (origin: string | NavigationOrigin) =>
            typeof origin === 'string' ? navigationOrigin(origin) : origin,
        remember: (origin: NavigationOrigin) => {
            saved.current = origin;
        },
        restore: (fallback = 'detail-play') =>
            restoreFocus(saved.current.focus, fallback, saved.current.scroll),
    };
}

export interface ResolutionRetry {
    retry: () => void;
    label?: string;
}

/** The notice for playback whose address could not be resolved. */
export const resolutionFailure = (
    restarted: boolean,
    { retry, label = 'Retry playback' }: ResolutionRetry
) =>
    [
        restarted
            ? 'Playback could not be restarted.'
            : 'Playback could not be resolved. Check the source and retry.',
        retry,
        label,
    ] as const;
