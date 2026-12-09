import type { DestroyRef } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationEnd, type Router } from '@angular/router';
import { combineLatest, filter, type Observable, of, take } from 'rxjs';

type IdleScheduler = (run: () => void, options: { timeout: number }) => number;

/** Warm playback after the first navigation and once a source is available. */
export function warmPlayerChunk(
    router: Pick<Router, 'events' | 'navigated'>,
    hasSources: Observable<boolean>,
    destroyRef: DestroyRef,
    load: () => Promise<unknown>,
    schedule: (run: () => void) => void = afterSettling
): void {
    const navigation = router.navigated
        ? of(null)
        : router.events.pipe(
              filter((event) => event instanceof NavigationEnd),
              take(1)
          );

    combineLatest([navigation, hasSources])
        .pipe(
            filter(([, ready]) => ready),
            take(1),
            takeUntilDestroyed(destroyRef)
        )
        .subscribe(() =>
            schedule(() => {
                if (!destroyRef.destroyed) {
                    // A failed warm-up is retried by the route that needs it.
                    load().catch(() => undefined);
                }
            })
        );
}

function afterSettling(run: () => void): void {
    const idle = (globalThis as { requestIdleCallback?: IdleScheduler })
        .requestIdleCallback;
    setTimeout(() => {
        if (idle) {
            idle(run, { timeout: 5000 });
        } else {
            run();
        }
    }, 1000);
}
