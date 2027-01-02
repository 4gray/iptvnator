import { DestroyRef, inject, signal, Signal } from '@angular/core';

/**
 * The class the remote-control layer (`tv.js`) puts on the root element
 * while a TV remote drives the page: the Android TV shell, and the desktop
 * couch mode.
 */
export const REMOTE_LAYER_CLASS = 'tv-shell';

/**
 * Whether a TV remote drives the page, kept current while the caller's
 * injector lives: the layer starts after the document does, and the couch
 * mode switches on and off. Must run in an injection context.
 */
export function injectRemoteLayer(): Signal<boolean> {
    const root = document.documentElement;
    const read = () => root.classList.contains(REMOTE_LAYER_CLASS);
    const active = signal(read());
    if (typeof MutationObserver === 'function') {
        const observer = new MutationObserver(() => active.set(read()));
        observer.observe(root, {
            attributes: true,
            attributeFilter: ['class'],
        });
        inject(DestroyRef).onDestroy(() => observer.disconnect());
    }
    return active.asReadonly();
}
