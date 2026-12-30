import { DOCUMENT } from '@angular/common';
import { DestroyRef, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { timer } from 'rxjs';

/**
 * Temporary rollback kill switch: set
 * `localStorage['settings:hosted-hidden-poll-pause'] = 'off'` and reopen the
 * Settings section to keep reading the hosted server state while the window
 * is hidden, as before. Scheduled for removal within two releases.
 */
export const HOSTED_HIDDEN_POLL_PAUSE_KILL_SWITCH_KEY =
    'settings:hosted-hidden-poll-pause';

function isHiddenPollPauseEnabled(): boolean {
    try {
        return (
            globalThis.localStorage?.getItem(
                HOSTED_HIDDEN_POLL_PAUSE_KILL_SWITCH_KEY
            ) !== 'off'
        );
    } catch {
        return true;
    }
}

/**
 * Runs `tick` on a timer until the calling component is destroyed. The timer
 * never stops, so local checks stay on time; `hidden` tells the tick to skip
 * the reads that only refresh what is on screen. A window that becomes
 * visible again gets one tick at once instead of up to one period later.
 *
 * Must be called in an injection context.
 */
export function pollHostedStatus(
    delayMs: number,
    periodMs: number,
    tick: (hidden: boolean) => void
): void {
    const document = inject(DOCUMENT);
    const destroyRef = inject(DestroyRef);
    const pauses = isHiddenPollPauseEnabled();

    timer(delayMs, periodMs)
        .pipe(takeUntilDestroyed(destroyRef))
        .subscribe(() => tick(pauses && document.hidden));

    if (!pauses) return;
    const onVisibilityChange = () => {
        if (!document.hidden) tick(false);
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    destroyRef.onDestroy(() =>
        document.removeEventListener('visibilitychange', onVisibilityChange)
    );
}
