/** Share only outstanding reads. Each caller keeps its own cancellation and
 * no completed response is retained across a later verification. */
export class PendingLibraryReads<T> {
    private readonly pending = new Map<
        string,
        {
            controller: AbortController;
            promise: Promise<T>;
            users: number;
        }
    >();

    run(
        key: string,
        signal: AbortSignal,
        read: (signal: AbortSignal) => Promise<T>
    ): Promise<T> {
        const cancelled = () => new DOMException('Cancelled.', 'AbortError');
        if (signal.aborted) return Promise.reject(cancelled());
        let entry = this.pending.get(key);
        if (!entry) {
            const controller = new AbortController();
            const promise = Promise.resolve().then(() =>
                read(controller.signal)
            );
            entry = { controller, promise, users: 0 };
            this.pending.set(key, entry);
            const retire = () => {
                if (this.pending.get(key) === entry) this.pending.delete(key);
            };
            void promise.then(retire, retire);
        }
        const owned = entry;
        owned.users++;
        return new Promise<T>((resolve, reject) => {
            let done = false;
            const finish = () => {
                if (done) return false;
                done = true;
                signal.removeEventListener('abort', cancel);
                if (--owned.users === 0 && this.pending.get(key) === owned) {
                    this.pending.delete(key);
                    owned.controller.abort();
                }
                return true;
            };
            const cancel = () => {
                if (finish()) reject(cancelled());
            };
            signal.addEventListener('abort', cancel);
            if (signal.aborted) cancel();
            void owned.promise.then(
                (result) => {
                    if (finish()) resolve(result);
                },
                (error) => {
                    if (finish()) reject(error);
                }
            );
        });
    }
}
