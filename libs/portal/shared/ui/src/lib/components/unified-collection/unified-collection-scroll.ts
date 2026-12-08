import {
    afterEveryRender,
    DestroyRef,
    inject,
    ElementRef,
} from '@angular/core';

import {
    currentPersonalNavigationState,
    ownPersonalNavigationState,
} from '@iptvnator/services/profiles';

const SCROLL_STATE_KEY = 'collectionScroll';

/**
 * Collection lists own their scrolling. Capture those offsets before the
 * list is replaced and restore them after the matching entry renders again.
 */
export function createCollectionScrollState(host: ElementRef<HTMLElement>) {
    const scrollers = () =>
        host.nativeElement.querySelectorAll<HTMLElement>(
            '[data-collection-scroll]'
        );
    const readSearch = () =>
        new URLSearchParams(location.search).get('q') ?? '';
    let pendingSearch = '';
    let pending: Record<string, [number, number]> = {};

    const clear = () => {
        pending = {};
    };
    for (const event of ['wheel', 'pointerdown', 'keydown']) {
        host.nativeElement.addEventListener(event, clear, { passive: true });
        inject(DestroyRef).onDestroy(() =>
            host.nativeElement.removeEventListener(event, clear)
        );
    }
    window.addEventListener('iptvnator-profile-switched', clear);
    inject(DestroyRef).onDestroy(() =>
        window.removeEventListener('iptvnator-profile-switched', clear)
    );
    afterEveryRender(() => {
        if (Object.keys(pending).length === 0) return;
        if (pendingSearch !== readSearch()) {
            clear();
            return;
        }
        if (
            host.nativeElement.querySelector(
                'app-watched-history[aria-busy="true"]'
            )
        )
            return;

        for (const element of scrollers()) {
            const key = element.dataset['collectionScroll'] ?? '';
            const position = pending[key];
            if (!position || element.closest('[aria-busy="true"]')) continue;

            const [left, top] = position;
            element.scrollLeft = left;
            element.scrollTop = top;
            // A shorter settled list clamps naturally; do not fight later user scroll.
            delete pending[key];
        }
    });

    return {
        commit(): void {
            const positions: typeof pending = {};
            for (const element of scrollers()) {
                positions[element.dataset['collectionScroll'] ?? ''] = [
                    element.scrollLeft,
                    element.scrollTop,
                ];
            }
            window.history.replaceState(
                {
                    ...window.history.state,
                    [SCROLL_STATE_KEY]: ownPersonalNavigationState({
                        positions,
                        search: readSearch(),
                    }),
                },
                document.title
            );
        },
        restore(): void {
            const state = currentPersonalNavigationState(
                window.history.state?.[SCROLL_STATE_KEY]
            ) as { positions?: typeof pending; search?: string } | null;
            pending = { ...state?.positions };
            pendingSearch = state?.search ?? readSearch();
        },
    };
}
