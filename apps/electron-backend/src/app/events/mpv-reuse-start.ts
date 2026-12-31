/**
 * The per-file start of a reuse load: the requested offset, else zero. A
 * `seek` right after `loadfile` runs before the file is loaded and mpv
 * rejects it, so the offset travels with the load itself and no seek is
 * sent on the reuse path.
 */
export function reuseStartSeconds(startTime: number | undefined): number {
    return typeof startTime === 'number' &&
        Number.isFinite(startTime) &&
        startTime >= 0
        ? startTime
        : 0;
}
