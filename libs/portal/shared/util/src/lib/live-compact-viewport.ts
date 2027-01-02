import { DestroyRef, inject, signal, Signal } from '@angular/core';
import {
    viewportMediaQuery,
    widthAbove,
    widthBelow,
} from '@iptvnator/ui/breakpoints';

/**
 * The compact desktop band for live TV: wider than the phone layout
 * (≤640px, where the categories rail is an off-canvas drawer) but too narrow
 * for the categories rail, the channel list and a usable player side by
 * side: above the `phone` step, up to the `desktop` one. The desktop
 * window's minimum width (900px) falls inside it.
 */
export const LIVE_COMPACT_VIEWPORT_QUERY = `${widthAbove('phone')} and ${widthBelow('desktop')}`;

/**
 * Whether the viewport is in the compact live band, kept current while the
 * caller's injector lives. `onChange` runs on every crossing, before the
 * signal updates. Must run in an injection context. Always `false` where
 * `matchMedia` is missing (JSDOM).
 */
export function injectLiveCompactViewport(
    onChange?: (compact: boolean) => void,
    query = LIVE_COMPACT_VIEWPORT_QUERY
): Signal<boolean> {
    const media = viewportMediaQuery(query);
    const compact = signal(media?.matches ?? false);
    if (media) {
        const listener = (event: MediaQueryListEvent) => {
            onChange?.(event.matches);
            compact.set(event.matches);
        };
        media.addEventListener('change', listener);
        inject(DestroyRef).onDestroy(() =>
            media.removeEventListener('change', listener)
        );
    }
    return compact.asReadonly();
}
