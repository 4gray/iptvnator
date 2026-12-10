import { signal } from '@angular/core';
import { EpgProgram } from '@iptvnator/shared/interfaces';
import { EpgGuideRowStatus } from '../epg-guide/epg-guide-programs.service';
import { EpgGuideChannel, EpgGuideWindow } from '../epg-guide/epg-guide-source';

/**
 * Programmes per row id. A row left out has no programme information; a row
 * mapped to `null` has no answer yet (a slow provider) and is asked again on
 * a later pass instead of being shown as empty.
 */
export type PanelTimelineLoad = (
    window: EpgGuideWindow
) => Promise<Map<string, EpgProgram[] | null>>;

/** Rows per request; the M3U programme IPC caps a read at 100 keys. */
export const PANEL_TIMELINE_LOAD_CHUNK = 100;
/** Quiet time after a scroll before the visible rows are requested. */
export const PANEL_TIMELINE_LOAD_DEBOUNCE_MS = 150;

const EMPTY: readonly EpgProgram[] = [];

function hasEpgKey(channel: EpgGuideChannel): boolean {
    return typeof channel.epgKey === 'string' && channel.epgKey.trim() !== '';
}

/**
 * Programme cache of the panel timeline. Only the rows the viewport renders
 * are ever requested, after a short quiet period, and each row once per
 * window: scrolling back over loaded rows asks nothing, and rows already
 * in flight are not asked twice. A new window or source aborts every
 * request and drops the cache.
 */
export class EpgPanelTimelineLoader {
    private readonly programs = signal<
        ReadonlyMap<string, readonly EpgProgram[]>
    >(new Map());
    private readonly statuses = signal<ReadonlyMap<string, EpgGuideRowStatus>>(
        new Map()
    );
    /** The EPG key each cached row was answered for. */
    private readonly boundKeys = new Map<string, string | null>();
    private scopeKey: unknown = undefined;
    private readonly requests = new Set<AbortController>();
    private timer: ReturnType<typeof setTimeout> | null = null;

    constructor(
        private readonly debounceMs = PANEL_TIMELINE_LOAD_DEBOUNCE_MS
    ) {}

    programsFor(id: string): readonly EpgProgram[] {
        return this.programs().get(id) ?? EMPTY;
    }

    statusFor(id: string): EpgGuideRowStatus {
        return this.statuses().get(id) ?? 'idle';
    }

    /**
     * Ask for the visible `rows` in `range` through `load`. A different
     * `scopeKey` (window, source or offset) starts from an empty cache.
     */
    ensure(
        rows: readonly EpgGuideChannel[],
        range: { fromMs: number; toMs: number },
        load: PanelTimelineLoad,
        scopeKey: unknown
    ): void {
        if (scopeKey !== this.scopeKey) {
            this.reset();
            this.scopeKey = scopeKey;
        }
        if (this.timer !== null) clearTimeout(this.timer);
        this.timer = setTimeout(() => {
            this.timer = null;
            if (scopeKey !== this.scopeKey) return;
            void this.run(rows, range, load, scopeKey);
        }, this.debounceMs);
    }

    dispose(): void {
        this.reset();
        this.scopeKey = undefined;
    }

    private async run(
        rows: readonly EpgGuideChannel[],
        range: { fromMs: number; toMs: number },
        load: PanelTimelineLoad,
        scopeKey: unknown
    ): Promise<void> {
        this.forgetRebound(rows);
        const statuses = this.statuses();
        const unbound = rows.filter(
            (row) => !hasEpgKey(row) && !statuses.has(row.id)
        );
        if (unbound.length) {
            unbound.forEach((row) => this.boundKeys.set(row.id, null));
            this.patch(unbound.map((row) => [row.id, 'none'] as const));
        }
        const wanted = rows.filter(
            (row) =>
                hasEpgKey(row) &&
                (!statuses.has(row.id) || statuses.get(row.id) === 'idle')
        );
        if (!wanted.length) return;
        const controller = new AbortController();
        this.requests.add(controller);
        wanted.forEach((row) => this.boundKeys.set(row.id, row.epgKey ?? null));
        this.patch(wanted.map((row) => [row.id, 'loading'] as const));
        for (let i = 0; i < wanted.length; i += PANEL_TIMELINE_LOAD_CHUNK) {
            const chunk = wanted.slice(i, i + PANEL_TIMELINE_LOAD_CHUNK);
            let result: Map<string, EpgProgram[] | null> | null = null;
            try {
                result = await load({
                    channels: chunk,
                    fromMs: range.fromMs,
                    toMs: range.toMs,
                    signal: controller.signal,
                });
            } catch {
                result = null;
            }
            if (controller.signal.aborted || scopeKey !== this.scopeKey) {
                return;
            }
            this.store(chunk, result);
        }
        this.requests.delete(controller);
    }

    /**
     * A row id can come to name another channel (a filter renumbers rows);
     * its cached answer then belongs to the old binding and is dropped.
     */
    private forgetRebound(rows: readonly EpgGuideChannel[]): void {
        const stale = rows.filter(
            (row) =>
                this.boundKeys.has(row.id) &&
                this.boundKeys.get(row.id) !== (row.epgKey ?? null)
        );
        if (!stale.length) return;
        const programs = new Map(this.programs());
        const statuses = new Map(this.statuses());
        for (const row of stale) {
            this.boundKeys.delete(row.id);
            programs.delete(row.id);
            statuses.delete(row.id);
        }
        this.programs.set(programs);
        this.statuses.set(statuses);
    }

    private store(
        chunk: readonly EpgGuideChannel[],
        result: Map<string, EpgProgram[] | null> | null
    ): void {
        const programs = new Map(this.programs());
        const entries: Array<readonly [string, EpgGuideRowStatus]> = [];
        for (const row of chunk) {
            // Rebound while in flight: the answer is for the old channel.
            if (this.boundKeys.get(row.id) !== (row.epgKey ?? null)) continue;
            const rowPrograms = result?.get(row.id);
            if (!result) {
                entries.push([row.id, 'error']);
            } else if (rowPrograms === undefined) {
                entries.push([row.id, 'none']);
            } else if (rowPrograms === null) {
                entries.push([row.id, 'idle']);
            } else {
                programs.set(row.id, rowPrograms);
                entries.push([row.id, 'loaded']);
            }
        }
        this.programs.set(programs);
        this.patch(entries);
    }

    private reset(): void {
        if (this.timer !== null) clearTimeout(this.timer);
        this.timer = null;
        for (const request of this.requests) request.abort();
        this.requests.clear();
        this.programs.set(new Map());
        this.statuses.set(new Map());
        this.boundKeys.clear();
    }

    private patch(
        entries: ReadonlyArray<readonly [string, EpgGuideRowStatus]>
    ) {
        const next = new Map(this.statuses());
        for (const [id, status] of entries) next.set(id, status);
        this.statuses.set(next);
    }
}

/** A different load function means a different source: it gets a new id. */
export class PanelTimelineLoadIds {
    private readonly ids = new WeakMap<PanelTimelineLoad, number>();
    private count = 0;

    of(load: PanelTimelineLoad): number {
        let id = this.ids.get(load);
        if (id === undefined) {
            id = ++this.count;
            this.ids.set(load, id);
        }
        return id;
    }
}
