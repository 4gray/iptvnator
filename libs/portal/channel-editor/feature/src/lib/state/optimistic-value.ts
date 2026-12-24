import { signal } from '@angular/core';

type Edit<T> = (value: T) => T;

/**
 * A value that shows its edits before they are saved. Taking a failed edit
 * back keeps the later ones: they are still on their way to storage.
 */
export class OptimisticValue<T> {
    private pending: readonly Edit<T>[] = [];
    private readonly current;
    readonly value;

    constructor(private stored: T) {
        this.current = signal(stored);
        this.value = this.current.asReadonly();
    }

    reset(stored: T): void {
        this.stored = stored;
        this.pending = [];
        this.current.set(stored);
    }

    apply(edit: Edit<T>): void {
        this.pending = [...this.pending, edit];
        this.current.update(edit);
    }

    /** `saved` is what storage holds now, by default the edit applied to it. */
    commit(edit: Edit<T>, saved = edit(this.stored)): void {
        this.stored = saved;
        this.drop(edit);
    }

    revert(edit: Edit<T>): void {
        this.drop(edit);
        this.current.set(
            this.pending.reduce((value, next) => next(value), this.stored)
        );
    }

    private drop(edit: Edit<T>): void {
        this.pending = this.pending.filter((item) => item !== edit);
    }
}
