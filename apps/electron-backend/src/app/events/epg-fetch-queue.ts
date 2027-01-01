export interface EpgImportSlot {
    /** Only set when parsing can start before the preceding worker exits. */
    previous?: Promise<void>;
    allowPreparation: () => void;
}

interface QueueEntry {
    ready: Promise<void>;
    done: Promise<void>;
    finished: boolean;
    url?: string;
}

/** At most one writer and one worker staging the next guide. */
export class EpgFetchQueue {
    private tail?: QueueEntry;

    /** Batch callers can offer a neighbour once this source starts saving. */
    preparationWindow(url: string): Promise<void> | undefined {
        return this.tail?.url === url ? this.tail.ready : undefined;
    }

    run<T>(
        operation: (slot: EpgImportSlot) => Promise<T>,
        url?: string
    ): Promise<T> {
        const previous = this.tail;
        let allowPreparation!: () => void;
        const ready = new Promise<void>((resolve) => {
            allowPreparation = resolve;
        });
        const start = () =>
            operation({
                previous: previous?.finished ? undefined : previous?.done,
                allowPreparation,
            });
        // Keep same-source retries, local files and database handoffs serial.
        const wait =
            url && /^https?:/i.test(url) && url !== previous?.url
                ? previous?.ready
                : previous?.done;
        const result = wait ? wait.then(start) : start();
        const settled = result.then(
            () => undefined,
            () => undefined
        );
        // A failed or cancelled preparation can finish before the writer.
        // It must not let a third source bypass that writer's shutdown.
        const done = previous
            ? Promise.all([previous.done, settled]).then(() => undefined)
            : settled;
        const entry = { ready, done, finished: false, url };
        this.tail = entry;
        void done.then(() => {
            entry.finished = true;
            allowPreparation();
            if (this.tail === entry) this.tail = undefined;
        });
        return result;
    }
}
