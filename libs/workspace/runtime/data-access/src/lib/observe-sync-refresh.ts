import { DestroyRef, inject } from '@angular/core';

/** Recheck consent when the window wakes, and poll while its sync is visible and enabled. */
export function observeSyncRefresh(onWake: () => void, poll: () => void): void {
    const events = ['online', 'focus', 'storage'];
    for (const event of events) window.addEventListener(event, onWake);
    const timer = setInterval(() => {
        if (!document.hidden) poll();
    }, 5000);
    inject(DestroyRef).onDestroy(() => {
        clearInterval(timer);
        for (const event of events) window.removeEventListener(event, onWake);
    });
}
