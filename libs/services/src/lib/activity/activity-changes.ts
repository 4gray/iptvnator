/** Renderer invalidation; the durable store remains the source of truth. */
const eventName = 'iptvnator-activity-changed';
let siblings: BroadcastChannel | null | undefined;

/** Windows sharing the store learn about a change here, not by polling it. */
function siblingWindows(): BroadcastChannel | null {
    if (siblings !== undefined) return siblings;
    siblings =
        typeof BroadcastChannel === 'undefined'
            ? null
            : new BroadcastChannel(eventName);
    if (siblings)
        siblings.onmessage = () => window.dispatchEvent(new Event(eventName));
    return siblings;
}

export function announceActivityChange(): void {
    window.dispatchEvent(new Event(eventName));
    siblingWindows()?.postMessage(null);
}
export function observeActivityChanges(refresh: () => void): () => void {
    siblingWindows();
    window.addEventListener(eventName, refresh);
    return () => window.removeEventListener(eventName, refresh);
}
