/**
 * Runs the async teardown on `will-quit` before the process is allowed to
 * exit.
 *
 * 'will-quit', not 'before-quit': the unsaved-settings close guard can
 * cancel a quit mid-flight by preventing the window close, and 'before-quit'
 * has already fired by then — tearing sessions and the DB worker down there
 * would leave a cancelled quit with the app open but playback and database
 * work destroyed. 'will-quit' only fires once every window close was allowed
 * through, including the windows `quitAndInstall()` closes for an update.
 *
 * The first `will-quit` is held while hosted setup releases its temporary
 * authorization and the database worker drains outstanding writes (including
 * the renderer's `pagehide` flush). The windows are already closed, so the
 * resumed quit goes straight through. Both tasks run with independent
 * deadlines so a slow database drain cannot consume the CLI cleanup budget.
 */

/** The database worker's own budgets normally end sooner. */
const QUIT_TEARDOWN_TIMEOUT_MS = 4000;
/** Allow browser launch (10 s), profile deletion (15 s) and file retries. */
const HOSTED_SETUP_TIMEOUT_MS = 30_000;

type QuitEvent = { preventDefault(): void };

export interface QuitTeardownApp {
    on(event: 'will-quit', listener: (event: QuitEvent) => void): unknown;
    quit(): void;
}

export interface QuitTeardownHooks {
    /** Stop immediately and return any pending hosted setup cleanup. */
    readonly stopNow: () => void | Promise<void>;
    /** Async teardown; `null` when there is nothing to wait for. */
    readonly drain: () => Promise<void> | null;
    readonly timeoutMs?: number;
}

export function registerQuitTeardown(
    app: QuitTeardownApp,
    hooks: QuitTeardownHooks
): void {
    let state: 'idle' | 'draining' | 'done' = 'idle';

    app.on('will-quit', (event) => {
        if (state === 'done') {
            return;
        }
        if (state === 'draining') {
            event.preventDefault();
            return;
        }

        const hosted = hooks.stopNow();
        const drain = hooks.drain();
        if (!hosted && !drain) {
            state = 'done';
            return;
        }

        state = 'draining';
        event.preventDefault();
        const drainTimeout = hooks.timeoutMs ?? QUIT_TEARDOWN_TIMEOUT_MS;
        void Promise.allSettled([
            hosted && settleWithin(hosted, HOSTED_SETUP_TIMEOUT_MS),
            drain && settleWithin(drain, drainTimeout),
        ]).then(() => {
            state = 'done';
            app.quit();
        });
    });
}

async function settleWithin(
    work: Promise<void>,
    timeoutMs: number
): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<void>((resolve) => {
        timer = setTimeout(resolve, timeoutMs);
    });
    try {
        await Promise.race([work, timeout]);
    } finally {
        clearTimeout(timer);
    }
}
