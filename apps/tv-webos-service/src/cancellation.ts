/** Node 8 has no AbortController: cancels one provider request. */
export class Cancellation {
    private listeners: Array<() => void> = [];
    cancelled = false;
    cancel() {
        if (this.cancelled) return;
        this.cancelled = true;
        const listeners = this.listeners;
        this.listeners = [];
        listeners.forEach((listener) => listener());
    }
    on(listener: () => void) {
        if (this.cancelled) listener();
        else this.listeners.push(listener);
    }
    off(listener: () => void) {
        this.listeners = this.listeners.filter((item) => item !== listener);
    }
}
