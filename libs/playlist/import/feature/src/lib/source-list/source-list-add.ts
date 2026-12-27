import {
    computed,
    DestroyRef,
    inject,
    signal,
    type Signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Actions, ofType } from '@ngrx/effects';
import { Store } from '@ngrx/store';
import { PlaylistActions, selectAllPlaylistsMeta } from '@iptvnator/m3u-state';
import { StalkerSessionService } from '@iptvnator/portal/stalker/data-access';
import type { ProviderImportCandidate } from '@iptvnator/shared/interfaces';
import {
    detectProviderImportList,
    MAX_LIST_SOURCES,
} from '@iptvnator/shared/interfaces/provider-import-list';
import { createSourceChecks, type SourceCheck } from './source-check';
import { storedSourceKeys, sourceKey } from './stored-sources';

export type SourceListPhase =
    'found' | 'checking' | 'checked' | 'adding' | 'done';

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

const MAX_PARALLEL = 3;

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
    const store = inject(Store);
    const stalkerSession = inject(StalkerSessionService);
    const checks = createSourceChecks();
    const destroyRef = inject(DestroyRef);

    const phase = signal<SourceListPhase>('found');
    const results = signal<ReadonlyMap<string, SourceCheck>>(new Map());
    const ticks = signal<ReadonlyMap<string, boolean>>(new Map());
    const running = signal<ReadonlySet<string>>(new Set());
    const progress = signal({ done: 0, total: 0 });
    /** Rows as they stood when Add was pressed, and which of them made it. */
    const outcome = signal<{ rows: SourceListRow[]; added: Set<string> }>({
        rows: [],
        added: new Set(),
    });
    let run: AbortController | null = null;
    /** Per server, what an earlier check may still have on the wire. */
    const onTheWire = new Map<string, Promise<unknown>>();
    const saves = new Map<string, (saved: boolean) => void>();

    const list = computed(() => detectProviderImportList(deps.text()));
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
    const ticked = computed(() => rows().filter((row) => row.ticked));
    const busy = computed(() => phase() === 'checking' || phase() === 'adding');

    inject(Actions)
        .pipe(ofType(PlaylistActions.addPlaylistSettled), takeUntilDestroyed())
        .subscribe(({ playlistId, saved }) => saves.get(playlistId)?.(saved));
    destroyRef.onDestroy(() => run?.abort());

    function reset(): void {
        run?.abort();
        run = null;
        phase.set('found');
        storedBefore.set(null);
        results.set(new Map());
        ticks.set(new Map());
        running.set(new Set());
    }

    function tick(key: string, on: boolean): void {
        if (busy()) return;
        ticks.update((all) => new Map(all).set(key, on));
    }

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

    /** Works through the rows server by server, a few servers at a time. */
    async function checkRows(
        pending: SourceListRow[],
        signal: AbortSignal
    ): Promise<void> {
        const servers = new Map<string, SourceListRow[]>();
        for (const row of pending) {
            const host = hostOf(row.candidate);
            servers.set(host, [...(servers.get(host) ?? []), row]);
        }
        const queue = [...servers];
        const advance = () =>
            progress.update((now) => ({ ...now, done: now.done + 1 }));

        const work = async () => {
            for (;;) {
                const next = queue.shift();
                if (!next || signal.aborted) return;
                const [host, accounts] = next;
                let silent: SourceCheck | null = null;
                for (const row of accounts) {
                    if (signal.aborted) return;
                    if (silent && row.candidate.kind !== 'm3u-url') {
                        record(row.key, silent);
                        advance();
                        continue;
                    }
                    setRunning(row.key, true);
                    await untilAborted(onTheWire.get(host), signal);
                    if (signal.aborted) return;
                    const { result, settled } = checks.check(
                        row.candidate,
                        signal
                    );
                    onTheWire.set(host, settled);
                    const check = await untilAborted(result, signal);
                    // Stopped: a row without an answer goes back to unchecked.
                    if (signal.aborted || !check) return;
                    setRunning(row.key, false);
                    record(row.key, check);
                    if (check.silent) silent = check;
                    advance();
                }
            }
        };
        await Promise.all(Array.from({ length: MAX_PARALLEL }, work));
    }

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
                    if (await save(row)) added.add(row.key);
                    else if (results().get(row.key)?.verdict !== 'fail')
                        record(row.key, NOT_SAVED);
                    progress.update((now) => ({ ...now, done: now.done + 1 }));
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

    /** Resolves once the source is in the user's storage, or is not. */
    function save(row: SourceListRow): Promise<boolean> {
        const playlist = checks.playlistFor(
            row.candidate,
            results().get(row.key)?.found,
            deps.autoImportEpg()
        );
        if (!playlist) return Promise.resolve(false);
        // As in the Stalker form: the session just negotiated replaces an
        // older one before the row can be used.
        if (playlist.macAddress)
            stalkerSession.publishImportedSession(playlist);
        return new Promise<boolean>((resolve) => {
            saves.set(playlist._id, resolve);
            store.dispatch(
                PlaylistActions.addPlaylist({ playlist, inBackground: true })
            );
        }).finally(() => saves.delete(playlist._id));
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

function hostOf(candidate: ProviderImportCandidate): string {
    const url = candidate.url ?? candidate.serverUrl ?? candidate.portalUrl;
    try {
        return new URL(url ?? '').host;
    } catch {
        return url ?? '';
    }
}

function untilAborted<T>(
    promise: Promise<T> | undefined,
    signal: AbortSignal
): Promise<T | undefined> {
    if (!promise || signal.aborted) return Promise.resolve(undefined);
    return new Promise((resolve) => {
        const stop = () => resolve(undefined);
        signal.addEventListener('abort', stop, { once: true });
        promise
            .then(resolve, stop)
            .finally(() => signal.removeEventListener('abort', stop));
    });
}
