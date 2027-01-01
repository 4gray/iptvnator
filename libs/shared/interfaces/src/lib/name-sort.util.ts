const NAME_SORT_COLLATOR = new Intl.Collator(undefined, {
    numeric: true,
    sensitivity: 'base',
});

/** Source order, or by display name. Shared by every channel and category list. */
export type NameSortMode = 'server' | 'name-asc' | 'name-desc';

function isNameSortMode(value: unknown): value is NameSortMode {
    return value === 'server' || value === 'name-asc' || value === 'name-desc';
}

// This lib also builds for Node (no DOM types); the helpers run in the renderer.
const storage = () =>
    (
        globalThis as {
            localStorage?: {
                getItem(key: string): string | null;
                setItem(key: string, value: string): void;
            };
        }
    ).localStorage;

export function restoreNameSortMode(
    storageKey: string,
    fallback: NameSortMode = 'server'
): NameSortMode {
    const storedValue = storage()?.getItem(storageKey);
    return isNameSortMode(storedValue) ? storedValue : fallback;
}

export function persistNameSortMode(
    storageKey: string,
    mode: NameSortMode
): void {
    storage()?.setItem(storageKey, mode);
}

/** Translation key of the mode's menu label; `server` names the source. */
export function getNameSortModeLabelKey(
    mode: NameSortMode,
    serverLabelKey = 'CHANNELS.SORT_SERVER_ORDER'
): string {
    if (mode === 'name-asc') return 'WORKSPACE.SORT_NAME_ASC';
    if (mode === 'name-desc') return 'WORKSPACE.SORT_NAME_DESC';
    return serverLabelKey;
}

/**
 * `server` returns `items` itself. Names are trimmed; pinned items keep
 * their source order ahead of the sorted rest.
 */
export function sortByName<T>(
    items: readonly T[],
    mode: NameSortMode,
    getDisplayName: (item: T) => string | null | undefined,
    isPinnedFirst: (item: T) => boolean = () => false
): readonly T[] {
    if (mode === 'server') {
        return items;
    }

    const pinnedItems = items.filter(isPinnedFirst);
    const sortableItems = items.filter((item) => !isPinnedFirst(item));

    return pinnedItems.concat(
        sortableItems.sort((a, b) => {
            const result = NAME_SORT_COLLATOR.compare(
                (getDisplayName(a) ?? '').trim(),
                (getDisplayName(b) ?? '').trim()
            );
            return mode === 'name-asc' ? result : -result;
        })
    );
}
