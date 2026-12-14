/**
 * Decides when a detail page (re)requests the details its route addresses:
 * once per key, plus one retry when the request was dropped. A store reset
 * (e.g. re-bootstrapping the same playlist after its connection or update
 * date changed) discards the in-flight request and leaves no item and no
 * error, which would otherwise keep the loading skeleton forever (#2517).
 * The single retry keeps a request that keeps ending empty from looping.
 */
export function createXtreamDetailsInitGate(): (
    key: string,
    idle: boolean
) => boolean {
    let lastKey: string | null = null;
    let retriedKey: string | null = null;

    return (key, idle) => {
        if (key !== lastKey) {
            lastKey = key;
            retriedKey = null;
            return true;
        }
        if (!idle || retriedKey === key) {
            return false;
        }
        retriedKey = key;
        return true;
    };
}

/** No details request running, no details and no error: a dropped request. */
export function isXtreamDetailsIdle(store: {
    isLoadingDetails(): boolean;
    selectedItem(): unknown;
    detailsError(): string | null;
}): boolean {
    return (
        !store.isLoadingDetails() &&
        !store.selectedItem() &&
        !store.detailsError()
    );
}
