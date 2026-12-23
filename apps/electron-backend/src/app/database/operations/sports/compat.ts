/**
 * Small stand-ins for ES2024+ collection helpers. The backend compiles
 * against the ES2020 library, so the sports engine cannot call
 * `Map.groupBy` or `Set.prototype.isDisjointFrom` directly.
 */

/** Groups items by key, keeping first-seen key order and item order. */
export function groupBy<T, K>(
    items: Iterable<T>,
    key: (item: T) => K
): Map<K, T[]> {
    const groups = new Map<K, T[]>();
    for (const item of items) {
        const k = key(item);
        const group = groups.get(k);
        if (group) group.push(item);
        else groups.set(k, [item]);
    }
    return groups;
}

/** True when the two sets share no value. */
export function isDisjoint<T>(a: Set<T>, b: Set<T>): boolean {
    for (const value of a) if (b.has(value)) return false;
    return true;
}

/** Last item matching the predicate, like `Array.prototype.findLast`. */
export function findLast<T>(
    items: readonly T[],
    predicate: (item: T) => boolean
): T | undefined {
    for (let i = items.length - 1; i >= 0; i--) {
        if (predicate(items[i])) return items[i];
    }
    return undefined;
}
