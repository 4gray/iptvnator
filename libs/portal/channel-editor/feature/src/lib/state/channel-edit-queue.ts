/** One saved change and how to take it back. */
export interface AppliedChange {
    readonly labelKey: string;
    readonly params?: object;
    readonly undo: () => void;
}

/** Runs writes one after another, so each starts from the previous result. */
export class EditQueue {
    private tail: Promise<unknown> = Promise.resolve();

    run(write: () => Promise<unknown>, onError: () => void): void {
        this.tail = this.tail.then(write).catch(onError);
    }

    settled(): Promise<unknown> {
        return this.tail;
    }
}
