import { lstatSync, readFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { setTimeout as delay } from 'node:timers/promises';

function present(path) {
    try {
        lstatSync(path);
        return true;
    } catch (error) {
        if (error.code === 'ENOENT') return false;
        throw error;
    }
}

/** Diagnostic-only snapshot. Never unlink, signal or reuse a display. */
export function inspectDisplay(display) {
    if (!/^\d+$/.test(display)) throw new Error('Invalid X display');
    const lockPath = '/tmp/.X' + display + '-lock';
    const lock = present(lockPath);
    const socket = present('/tmp/.X11-unix/X' + display);
    let pid = null;
    if (lock) {
        try {
            const stat = lstatSync(lockPath);
            if (!stat.isFile() || stat.size > 32) {
                throw new Error('Unexpected display lock type or size');
            }
            const candidate = readFileSync(lockPath, 'utf8').trim();
            if (/^[1-9]\d+$/.test(candidate)) pid = Number(candidate);
        } catch (error) {
            if (error.code !== 'ENOENT') throw error;
        }
    }
    return { lock, socket, pid };
}

export function assertDisplayVacant(display, inspect = inspectDisplay) {
    const state = inspect(display);
    if (state.lock || state.socket) {
        throw new Error(
            'Display ' +
                display +
                ' is already occupied: ' +
                JSON.stringify(state)
        );
    }
}

/**
 * Xvfb wrapper exit can precede removal of its lock/socket. Only postflight
 * calls may wait; preflight remains immediate and never waits on a foreign
 * display. Success still requires both filesystem witnesses to disappear.
 */
export async function waitForDisplayRelease(
    display,
    {
        inspect = inspectDisplay,
        now = () => performance.now(),
        sleep = delay,
        timeoutMs = 3000,
        intervalMs = 50,
    } = {}
) {
    const begin = now();
    const deadline = begin + timeoutMs;
    const initial = inspect(display);
    let state = initial;
    while (state.lock || state.socket) {
        const remaining = deadline - now();
        if (remaining <= 0) {
            throw new Error(
                'Display ' +
                    display +
                    ' did not release: ' +
                    JSON.stringify({
                        waitedMs: Math.round(now() - begin),
                        initial,
                        final: state,
                    })
            );
        }
        await sleep(Math.min(intervalMs, remaining));
        const previous = state;
        state = inspect(display);
        if (
            (!previous.lock && state.lock) ||
            (initial.pid && state.pid && initial.pid !== state.pid)
        ) {
            throw new Error(
                'Display ' +
                    display +
                    ' lock changed owner: ' +
                    JSON.stringify({ initial, final: state })
            );
        }
    }
    return { waitedMs: Math.round(now() - begin), initial, final: state };
}
