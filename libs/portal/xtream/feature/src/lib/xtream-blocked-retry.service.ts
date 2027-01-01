import {
    computed,
    DestroyRef,
    effect,
    inject,
    Injectable,
    signal,
    untracked,
} from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import { injectTranslationTick } from '@iptvnator/services/translation-tick';

/**
 * Seconds before each automatic retry of an unreachable source; the last
 * step repeats. Most outages end on their own, so the screen keeps trying
 * instead of waiting for a click, but backs off to spare the server.
 */
const XTREAM_AUTO_RETRY_DELAYS_S = [30, 60, 120, 300] as const;

/**
 * The content gate's helper for the source signal screen: retries an
 * unreachable source on a backing-off schedule with a visible countdown,
 * and formats the expiry date of an expired account.
 */
@Injectable()
export class XtreamBlockedRetryService {
    private readonly translate = inject(TranslateService);
    private readonly language = injectTranslationTick();

    private readonly secondsLeft = signal<number | null>(null);
    private attempt = 0;
    private timer: ReturnType<typeof setInterval> | null = null;

    readonly countdownLabel = computed(() => {
        this.language();
        const left = this.secondsLeft();
        if (left === null) return null;
        const minutes = Math.floor(left / 60);
        const seconds = String(left % 60).padStart(2, '0');
        return this.translate.instant('PORTALS.SIGNAL_VIEW.NEXT_TRY', {
            time: `${minutes}:${seconds}`,
        });
    });

    constructor() {
        inject(DestroyRef).onDestroy(() => this.stop());
    }

    /**
     * While `active()` holds, counts down and calls `retry` at zero; each
     * failed retry waits longer. A retry briefly leaves the state while it
     * loads, so only `healthy()` (the catalog came back) or a different
     * `source()` resets the schedule.
     */
    watch(
        active: () => boolean,
        retry: () => void,
        healthy: () => boolean,
        source: () => string | null
    ): void {
        let lastSource: string | null | undefined;
        effect(() => {
            const isActive = active();
            const isHealthy = healthy();
            const current = source();
            untracked(() => {
                // Another source starts its own schedule at the first step.
                if (current !== lastSource) {
                    lastSource = current;
                    this.attempt = 0;
                    this.stop();
                }
                if (isHealthy) this.attempt = 0;
                if (!isActive) {
                    this.stop();
                    return;
                }
                if (this.timer === null) this.start(retry);
            });
        });
    }

    expiryLabel(expiresAtSeconds: number | null): string | null {
        this.language();
        if (!expiresAtSeconds || expiresAtSeconds <= 0) return null;
        let date: string;
        try {
            date = new Intl.DateTimeFormat(
                this.translate.currentLang ||
                    this.translate.defaultLang ||
                    'en',
                { year: 'numeric', month: 'long', day: 'numeric' }
            ).format(new Date(expiresAtSeconds * 1000));
        } catch {
            date = new Date(expiresAtSeconds * 1000).toDateString();
        }
        return this.translate.instant('PORTALS.SIGNAL_VIEW.EXPIRED_ON', {
            date,
        });
    }

    private start(retry: () => void): void {
        const delays = XTREAM_AUTO_RETRY_DELAYS_S;
        this.secondsLeft.set(delays[Math.min(this.attempt, delays.length - 1)]);
        this.timer = setInterval(() => {
            const left = (this.secondsLeft() ?? 1) - 1;
            if (left > 0) {
                this.secondsLeft.set(left);
                return;
            }
            this.attempt += 1;
            this.stop();
            // The next, longer wait starts now; if the retry unblocks the
            // source, leaving the state stops it.
            this.start(retry);
            retry();
        }, 1000);
    }

    private stop(): void {
        if (this.timer !== null) {
            clearInterval(this.timer);
            this.timer = null;
        }
        this.secondsLeft.set(null);
    }
}
