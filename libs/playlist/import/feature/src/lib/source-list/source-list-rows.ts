import { computed, inject, signal, type Signal } from '@angular/core';
import { Store } from '@ngrx/store';
import { selectAllPlaylistsMeta } from '@iptvnator/m3u-state';
import type { ProviderImportCandidate } from '@iptvnator/shared/interfaces';
import { detectProviderImportList } from '@iptvnator/shared/interfaces/provider-import-list';
import type { SourceCheck } from './source-check';
import { sourceKey, storedSourceKeys } from './stored-sources';

export interface SourceListRow {
    key: string;
    candidate: ProviderImportCandidate;
    /** Text that brings the source back when pasted again. */
    source: string;
    /** Already among the user's sources. */
    known: boolean;
    running: boolean;
    check: SourceCheck | null;
    selectable: boolean;
    ticked: boolean;
}

/** The rows of a pasted list with what is known and chosen about each. */
export function createSourceListRows(text: Signal<string>) {
    const store = inject(Store);
    const results = signal<ReadonlyMap<string, SourceCheck>>(new Map());
    const ticks = signal<ReadonlyMap<string, boolean>>(new Map());
    const running = signal<ReadonlySet<string>>(new Set());

    const list = computed(() => detectProviderImportList(text()));
    const playlists = store.selectSignal(selectAllPlaylistsMeta);
    const stored = computed(() => storedSourceKeys(playlists() ?? []));

    /** Fixed while adding, or every row added would read "Already added". */
    const storedBefore = signal<ReadonlySet<string> | null>(null);

    const rows = computed<SourceListRow[]>(() =>
        (list()?.entries ?? []).map(({ key, candidate, source }) => {
            const check = results().get(key) ?? null;
            const known = (storedBefore() ?? stored()).has(
                sourceKey(candidate)
            );
            const selectable = !known && (check?.addable ?? true);
            return {
                key,
                candidate,
                source,
                known,
                running: running().has(key),
                check,
                selectable,
                ticked:
                    selectable &&
                    (ticks().get(key) ?? (check?.verdict ?? 'ok') === 'ok'),
            };
        })
    );

    function record(key: string, check: SourceCheck): void {
        results.update((all) => new Map(all).set(key, check));
        // The verdict decides anew whether the source is worth adding.
        ticks.update((all) => {
            const next = new Map(all);
            next.delete(key);
            return next;
        });
    }

    function setRunning(key: string, on: boolean): void {
        running.update((all) => {
            const next = new Set(all);
            if (on) next.add(key);
            else next.delete(key);
            return next;
        });
    }

    function clear(): void {
        storedBefore.set(null);
        results.set(new Map());
        ticks.set(new Map());
        running.set(new Set());
    }

    return {
        list,
        stored,
        storedBefore,
        results,
        ticks,
        running,
        rows,
        record,
        setRunning,
        clear,
    };
}
