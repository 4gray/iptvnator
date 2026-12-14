/**
 * Remembers whether a sync client reported a change since the last repaint.
 * Sync polls every few seconds; an idle poll must not reload every view.
 */
export function syncChangeFlag(eventName: string) {
    let dirty = false;
    return {
        /** The client changed stored data: invalidate views now. */
        announce(): void {
            dirty = true;
            window.dispatchEvent(new Event(eventName));
        },
        /** A new client projects differently; the next pull repaints. */
        mark(): void {
            dirty = true;
        },
        /** True once per change, so the caller repaints only when needed. */
        take(): boolean {
            const changed = dirty;
            dirty = false;
            return changed;
        },
    };
}
