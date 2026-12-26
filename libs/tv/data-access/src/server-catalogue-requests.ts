/** Bound server-wide cold/refresh builds from this TV provider to two in-flight
 * catalogue calls. Retiring the provider cancels both queued and active calls. */
export class ServerCatalogueRequests {
    private active = 0;
    private readonly closed = new AbortController();
    private readonly waiting: (() => void)[] = [];

    run<T>(
        signal: AbortSignal,
        request: (signal: AbortSignal) => Promise<T>
    ): Promise<T> {
        const job = new AbortController();
        const retire = () => job.abort();
        const lifetime = this.closed.signal;
        signal.addEventListener('abort', retire);
        lifetime.addEventListener('abort', retire);
        if (signal.aborted || lifetime.aborted) retire();
        const cleanup = () => {
            signal.removeEventListener('abort', retire);
            lifetime.removeEventListener('abort', retire);
        };
        return new Promise<T>((resolve, reject) => {
            const cancelled = () => new Error('Catalogue request cancelled.');
            const leaveQueue = () => {
                const index = this.waiting.indexOf(start);
                if (index >= 0) this.waiting.splice(index, 1);
                cleanup();
                reject(cancelled());
            };
            const start = () => {
                job.signal.removeEventListener('abort', leaveQueue);
                if (job.signal.aborted) {
                    cleanup();
                    reject(cancelled());
                    return;
                }
                this.active++;
                void request(job.signal)
                    .then(resolve, reject)
                    .finally(() => {
                        cleanup();
                        this.active--;
                        this.waiting.shift()?.();
                    });
            };
            if (job.signal.aborted) {
                cleanup();
                reject(cancelled());
            } else if (this.active < 2) {
                start();
            } else {
                job.signal.addEventListener('abort', leaveQueue);
                this.waiting.push(start);
            }
        });
    }
    dispose() {
        this.closed.abort();
    }
}
