import {
    computed,
    DestroyRef,
    inject,
    signal,
    type Signal,
} from '@angular/core';
import { MAX_LIST_SOURCES } from '@iptvnator/shared/interfaces/provider-import-list';
import type { SourceCheck } from './source-check';
import { createCheckQueue } from './source-check-queue';
import { createSourceListRows, type SourceListRow } from './source-list-rows';
import { createSourceSave } from './source-save';

export type SourceListPhase =
    'found' | 'checking' | 'checked' | 'adding' | 'done';

const NOT_SAVED: SourceCheck = {
    verdict: 'fail',
    messageKey: 'HOME.SOURCE_LIST.STATUS.NOT_SAVED',
    addable: true,
};

/**
 * Checks and adds the sources of a pasted list, from the paste view.
 *
 * As with a single source, nothing is sent before the user presses a button.
 * A check asks at most three servers at a time and each server for one
 * account at a time: providers block addresses that log in to many accounts
 * at once, and a Stalker portal drops a session another login replaces.
 */
export function createSourceListAdd(deps: {
    text: Signal<string>;
    autoImportEpg: Signal<boolean>;
}) {
    const { list, stored, storedBefore, results, ticks, running, ...model } =
        createSourceListRows(deps.text);
    const { rows, record, setRunning } = model;
    const save = createSourceSave(deps.autoImportEpg);

    const phase = signal<SourceListPhase>('found');
    const progress = signal({ done: 0, total: 0 });
    /** Rows as they stood when Add was pressed, and which of them made it. */
    const outcome = signal<{ rows: SourceListRow[]; added: Set<string> }>({
        rows: [],
        added: new Set(),
    });
    let run: AbortController | null = null;

    const ticked = computed(() => rows().filter((row) => row.ticked));
    const busy = computed(() => phase() === 'checking' || phase() === 'adding');

    inject(DestroyRef).onDestroy(() => run?.abort());

    function reset(): void {
        run?.abort();
        run = null;
        phase.set('found');
        model.clear();
    }

    function tick(key: string, on: boolean): void {
        if (busy()) return;
        ticks.update((all) => new Map(all).set(key, on));
    }

    function advance(): void {
        progress.update((now) => ({ ...now, done: now.done + 1 }));
    }

    const checkRows = createCheckQueue({
        started: (row) => setRunning(row.key, true),
        answered: (row, check) => {
            setRunning(row.key, false);
            record(row.key, check);
            advance();
        },
    });

    async function check(): Promise<void> {
        if (busy()) return;
        // Again: whatever has not passed yet, also when it is not ticked.
        const pending = rows().filter(
            (row) =>
                !row.known &&
                (row.check ? row.check.verdict !== 'ok' : row.ticked)
        );
        if (pending.length === 0) return;
        const owned = (run = new AbortController());
        progress.set({ done: 0, total: pending.length });
        results.update((all) => {
            const next = new Map(all);
            pending.forEach((row) => next.delete(row.key));
            return next;
        });
        phase.set('checking');
        await checkRows(pending, owned.signal);
        if (run !== owned || owned.signal.aborted) return;
        phase.set('checked');
    }

    function stop(): void {
        if (phase() !== 'checking') return;
        run?.abort();
        running.set(new Set());
        phase.set(results().size > 0 ? 'checked' : 'found');
    }

    async function add(): Promise<void> {
        if (busy() || ticked().length === 0) return;
        const owned = (run = new AbortController());
        const picked = new Set(ticked().map((row) => row.key));
        const all = rows().filter((row) => !row.known);
        // A playlist link that was not checked is downloaded now.
        const missing = all.filter(
            (row) =>
                picked.has(row.key) &&
                row.candidate.kind === 'm3u-url' &&
                !row.check?.found
        );
        progress.set({ done: 0, total: picked.size + missing.length });
        outcome.set({ rows: [], added: new Set() });
        storedBefore.set(stored());
        phase.set('adding');
        await checkRows(missing, owned.signal);
        if (owned.signal.aborted) return;

        const added = new Set<string>();
        await Promise.all(
            all
                .filter((row) => picked.has(row.key))
                .map(async (row) => {
                    if (await save(row, results().get(row.key)?.found))
                        added.add(row.key);
                    else if (results().get(row.key)?.verdict !== 'fail')
                        record(row.key, NOT_SAVED);
                    advance();
                })
        );
        if (owned.signal.aborted) return;
        outcome.set({
            rows: all.map((row) => ({
                ...row,
                check: results().get(row.key) ?? null,
            })),
            added,
        });
        phase.set('done');
    }

    return {
        phase: phase.asReadonly(),
        /** The paste holds a list, or the result of one is on screen. */
        active: computed(() => list() !== null),
        rows,
        ticked,
        busy,
        progress: progress.asReadonly(),
        added: computed(() =>
            outcome().rows.filter((row) => outcome().added.has(row.key))
        ),
        notAdded: computed(() =>
            outcome().rows.filter((row) => !outcome().added.has(row.key))
        ),
        skipped: computed(() => list()?.skipped ?? []),
        omitted: computed(() => list()?.omitted ?? 0),
        limit: MAX_LIST_SOURCES,
        reset,
        tick,
        check,
        stop,
        add,
    };
}

export type SourceListAdd = ReturnType<typeof createSourceListAdd>;
