/**
 * What a click on `target` covers: with Shift, every key from the last one
 * clicked to it as listed; otherwise, or when that one is not listed, `target`.
 */
export function checkboxRange<K>(
    listed: readonly K[],
    last: K | null,
    target: K,
    shift: boolean
): readonly K[] {
    const from = shift && last !== null ? listed.indexOf(last) : -1;
    const to = listed.indexOf(target);
    return from < 0 || to < 0
        ? [target]
        : listed.slice(Math.min(from, to), Math.max(from, to) + 1);
}
