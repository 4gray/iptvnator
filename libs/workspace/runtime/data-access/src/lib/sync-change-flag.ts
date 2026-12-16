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
        /** Repaint once per change; a failed repaint is retried next time. */
        async publish(repaint: () => Promise<unknown>): Promise<void> {
            if (!dirty) return;
            dirty = false;
            try {
                await repaint();
            } catch (error) {
                dirty = true;
                throw error;
            }
        },
    };
}
