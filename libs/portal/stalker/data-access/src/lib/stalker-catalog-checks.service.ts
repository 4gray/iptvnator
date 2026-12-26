import { Injectable, signal } from '@angular/core';
import type {
    StalkerCatalogStatus,
    StalkerCatalogType,
    StalkerCatalogTypeState,
} from '@iptvnator/shared/interfaces';

/** Days between automatic checks; `0` leaves every check to the user. */
const STALKER_CATALOG_CHECK_INTERVALS = [0, 1, 3, 7] as const;
type StalkerCatalogCheckInterval =
    (typeof STALKER_CATALOG_CHECK_INTERVALS)[number];

/** How the last refresh of a finished copy ended. */
export interface StalkerCatalogCheckResult {
    /** ISO time the check ended. */
    at: string;
    /** `complete`, or the status that ended it early. */
    outcome: StalkerCatalogStatus;
    /** Titles the copy did not hold before, by content type. */
    added: Partial<Record<StalkerCatalogType, number>>;
    /** Started by the schedule, not by the user. */
    scheduled: boolean;
    /** The user has opened the panel that reports it. */
    seen: boolean;
    /** The user closed the report: the panel no longer shows it. */
    dismissed?: boolean;
}

export interface StalkerCatalogCheckRecord {
    intervalDays: StalkerCatalogCheckInterval;
    last?: StalkerCatalogCheckResult;
    /**
     * What a check that has not ended has found so far. Stored, so that a
     * check the app's exit interrupted still reports all of it.
     */
    pending?: Pick<StalkerCatalogCheckResult, 'added' | 'scheduled'>;
}

export const STALKER_CATALOG_CHECKS_STORAGE_KEY =
    'iptvnator.stalkerCatalogChecks';
const DAY_MS = 24 * 60 * 60 * 1000;
const NO_RECORD: StalkerCatalogCheckRecord = { intervalDays: 0 };

type Records = Readonly<Record<string, StalkerCatalogCheckRecord>>;

function readStored(): Records {
    try {
        const stored: unknown = JSON.parse(
            localStorage.getItem(STALKER_CATALOG_CHECKS_STORAGE_KEY) ?? '{}'
        );
        return stored && typeof stored === 'object' && !Array.isArray(stored)
            ? (stored as Records)
            : {};
    } catch {
        return {};
    }
}

/**
 * Whether the schedule should check this source now. Only a copy that has
 * been read in full once is checked, and never one that is being read.
 * A check that failed is tried again one interval after it failed, not at
 * every look, so a portal that refuses is left alone meanwhile.
 */
export function isStalkerCatalogCheckDue(
    record: StalkerCatalogCheckRecord,
    types: readonly StalkerCatalogTypeState[],
    now: number
): boolean {
    if (
        !(record.intervalDays > 0) ||
        types.length === 0 ||
        types.some(
            (state) =>
                !state.completedAt ||
                state.status === 'queued' ||
                state.status === 'running'
        )
    ) {
        return false;
    }
    const times = [
        record.last?.at,
        ...types.map((state) => state.checkedAt ?? state.completedAt),
    ]
        .map((time) => (time ? Date.parse(time) : Number.NaN))
        .filter((time) => !Number.isNaN(time));
    return now - Math.max(...times) >= record.intervalDays * DAY_MS;
}

/**
 * What the user chose and was last told about the refreshes of each local
 * Stalker copy: how often to look for new titles, and how the last look
 * ended. Kept in localStorage: it describes this device's copy, and losing
 * it only returns a source to manual checks.
 */
@Injectable({ providedIn: 'root' })
export class StalkerCatalogChecksService {
    private readonly records = signal<Records>(readStored());
    /** Checks that are running: what they have found so far. */
    private readonly pending = new Map<
        string,
        Pick<StalkerCatalogCheckResult, 'added' | 'scheduled'>
    >();
    private readonly scheduledNext = new Set<string>();
    /** Sources whose running pass is a check of a finished copy. */
    readonly checking = signal<readonly string[]>([]);
    readonly all = this.records.asReadonly();

    record(playlistId: string): StalkerCatalogCheckRecord {
        return this.records()[playlistId] ?? NO_RECORD;
    }

    setInterval(playlistId: string, intervalDays: number): void {
        if (
            !STALKER_CATALOG_CHECK_INTERVALS.includes(
                intervalDays as StalkerCatalogCheckInterval
            )
        ) {
            return;
        }
        this.write(playlistId, {
            ...this.record(playlistId),
            intervalDays: intervalDays as StalkerCatalogCheckInterval,
        });
    }

    /** The next check of this source is the schedule's, not the user's. */
    expectScheduled(playlistId: string): void {
        this.scheduledNext.add(playlistId);
    }

    /**
     * A pass over a finished copy starts, or, with `isResumed`, goes on
     * after the app was closed in the middle of it.
     */
    begin(playlistId: string, isResumed = false): void {
        const pending = (isResumed && this.record(playlistId).pending) || {
            added: {},
            scheduled: this.scheduledNext.delete(playlistId),
        };
        this.pending.set(playlistId, pending);
        this.write(playlistId, { ...this.record(playlistId), pending });
        this.checking.update((ids) => [...new Set([...ids, playlistId])]);
    }

    /** A stored page held this many titles the copy did not know. */
    found(playlistId: string, type: StalkerCatalogType, count: number): void {
        const pending = this.pending.get(playlistId);
        if (pending && count > 0) {
            const added = {
                ...pending.added,
                [type]: (pending.added[type] ?? 0) + count,
            };
            this.pending.set(playlistId, { ...pending, added });
            this.write(playlistId, {
                ...this.record(playlistId),
                pending: { ...pending, added },
            });
        }
    }

    /**
     * One content type ended. The check is over with the last type, or
     * with the first one that did not reach its end.
     */
    ended(
        playlistId: string,
        status: StalkerCatalogStatus,
        isLastType: boolean
    ): void {
        const pending = this.pending.get(playlistId);
        if (!pending || (status === 'complete' && !isLastType)) {
            return;
        }
        this.close(playlistId);
        this.write(playlistId, {
            ...this.record(playlistId),
            last: {
                at: new Date().toISOString(),
                outcome: status,
                added: pending.added,
                scheduled: pending.scheduled,
                seen: false,
            },
        });
    }

    /** The user stopped the check: there is no outcome to report. */
    cancel(playlistId: string): void {
        this.close(playlistId);
    }

    markSeen(playlistId: string): void {
        const record = this.record(playlistId);
        if (record.last && !record.last.seen) {
            this.write(playlistId, {
                ...record,
                last: { ...record.last, seen: true },
            });
        }
    }

    /** Closes the report of the last check; a new check reports again. */
    dismiss(playlistId: string): void {
        const record = this.record(playlistId);
        if (record.last && !record.last.dismissed) {
            this.write(playlistId, {
                ...record,
                last: { ...record.last, seen: true, dismissed: true },
            });
        }
    }

    /** The copy was removed: its schedule and its last result go too. */
    forget(playlistId: string): void {
        this.close(playlistId);
        if (this.records()[playlistId]) {
            const rest = { ...this.records() };
            delete rest[playlistId];
            this.store(rest);
        }
    }

    private close(playlistId: string): void {
        this.pending.delete(playlistId);
        this.scheduledNext.delete(playlistId);
        const { pending, ...record } = this.record(playlistId);
        if (pending) {
            this.write(playlistId, record);
        }
        if (this.checking().includes(playlistId)) {
            this.checking.update((ids) =>
                ids.filter((id) => id !== playlistId)
            );
        }
    }

    private write(playlistId: string, record: StalkerCatalogCheckRecord): void {
        this.store({ ...this.records(), [playlistId]: record });
    }

    private store(records: Records): void {
        this.records.set(records);
        try {
            localStorage.setItem(
                STALKER_CATALOG_CHECKS_STORAGE_KEY,
                JSON.stringify(records)
            );
        } catch {
            // Storage is full or blocked: the choice lasts for this run.
        }
    }
}
