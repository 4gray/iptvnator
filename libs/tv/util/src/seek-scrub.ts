/** Seconds per arrow press; holding the key covers a long film quickly. */
export function scrubStep(presses: number): number {
    if (presses > 24) return 120;
    if (presses > 12) return 60;
    if (presses > 5) return 30;
    return 10;
}
export function scrubTarget(
    from: number,
    direction: 1 | -1,
    presses: number,
    duration: number
): number {
    return Math.max(
        0,
        Math.min(duration, from + direction * scrubStep(presses))
    );
}
