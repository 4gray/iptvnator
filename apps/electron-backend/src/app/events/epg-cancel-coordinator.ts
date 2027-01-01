import {
    epgSourceGeneration,
    epgSourceRequestedGeneration,
    retireEpgSource,
} from './epg-source-generation';
import type { ActiveEpgFetch, EpgFetchOutcome } from './epg-fetch-operation';
import type { QueuedImportReservation } from './epg-clear-coordinator';
import type {
    EpgProgressDetails,
    EpgProgressStats,
    EpgProgressStatus,
} from './epg-worker.service';

export interface InFlightEpgFetch {
    generation: number;
    importId: number;
    promise: Promise<EpgFetchOutcome>;
    cancelQueued: () => boolean;
}

export interface LiveEpgProgressSnapshot {
    status: 'queued' | 'loading';
    stats?: EpgProgressStats;
    queuePosition?: number;
    generation: number;
    details?: EpgProgressDetails;
}

export interface EpgCancelContext {
    workerFetches: Map<string, ActiveEpgFetch>;
    inFlightFetches: Map<string, InFlightEpgFetch>;
    queuedBatchImportIds: Map<string, QueuedImportReservation>;
    emitCancelled: (url: string, generation: number, importId?: number) => void;
    emitSnapshot: (url: string, snapshot: LiveEpgProgressSnapshot) => void;
}

/** Coordinates queued import IDs and targeted user cancellation. */
export class EpgCancelCoordinator {
    private nextImportId = 0;
    private readonly liveProgress = new Map<string, LiveEpgProgressSnapshot>();

    constructor(private readonly context: EpgCancelContext) {}

    recordProgress(
        url: string,
        status: EpgProgressStatus,
        generation: number,
        stats?: EpgProgressStats,
        queuePosition?: number,
        details?: EpgProgressDetails
    ): void {
        const normalized = url.trim();
        if (!normalized) return;
        const prev = this.liveProgress.get(normalized);
        if (prev) {
            if (generation < prev.generation) return;
            if (
                generation === prev.generation &&
                details?.importId !== undefined &&
                prev.details?.importId !== undefined &&
                details.importId < prev.details.importId
            ) {
                return;
            }
        }
        if (status === 'queued' || status === 'loading') {
            this.liveProgress.set(normalized, {
                status,
                stats,
                queuePosition,
                generation,
                details,
            });
            return;
        }
        this.liveProgress.delete(normalized);
    }

    replayInFlightProgress(url: string, generation: number): void {
        const normalized = url.trim();
        const inFlight = this.context.inFlightFetches.get(normalized);
        if (!inFlight || inFlight.generation !== generation) return;
        const active = this.context.workerFetches.get(normalized);
        const isActiveWorker = active?.importId === inFlight.importId;
        if (isActiveWorker && (active.isTerminal() || active.isCancelling())) {
            return;
        }
        const snapshot = this.liveProgress.get(normalized);
        if (
            snapshot &&
            snapshot.generation === inFlight.generation &&
            snapshot.details?.importId === inFlight.importId
        ) {
            this.context.emitSnapshot(normalized, snapshot);
            return;
        }
        this.context.emitSnapshot(normalized, {
            status: isActiveWorker ? 'loading' : 'queued',
            generation: inFlight.generation,
            details: {
                ...(isActiveWorker ? { phase: 'parsing' as const } : {}),
                importId: inFlight.importId,
            },
        });
    }

    allocateImportId(url: string, generation: number): number {
        const queued = this.context.queuedBatchImportIds.get(url);
        const importId =
            queued && queued.generation === generation
                ? queued.importId
                : ++this.nextImportId;
        if (queued?.importId === importId) {
            this.context.queuedBatchImportIds.delete(url);
        }
        return importId;
    }

    getSharedInFlight(
        url: string,
        generation: number
    ): Promise<EpgFetchOutcome> | undefined {
        const normalized = url.trim();
        const inFlight = this.context.inFlightFetches.get(normalized);
        if (!inFlight || inFlight.generation !== generation) return undefined;
        const active = this.context.workerFetches.get(normalized);
        const activeTerminal =
            active?.importId === inFlight.importId &&
            (active.isTerminal() || active.isCancelling());
        return activeTerminal ? undefined : inFlight.promise;
    }

    registerQueuedImport(url: string, generation: number): number {
        const normalized = url.trim();
        const existingQueued = this.context.queuedBatchImportIds.get(normalized);
        if (existingQueued && existingQueued.generation === generation) {
            return existingQueued.importId;
        }
        const importId = ++this.nextImportId;
        this.context.queuedBatchImportIds.set(normalized, {
            generation,
            importId,
        });
        return importId;
    }

    clearQueuedImport(url: string, importId: number | undefined): void {
        if (importId === undefined) return;
        const normalized = url.trim();
        if (
            this.context.queuedBatchImportIds.get(normalized)?.importId ===
            importId
        ) {
            this.context.queuedBatchImportIds.delete(normalized);
        }
    }

    settleSkippedQueuedImport(url: string, generation: number): void {
        const queued = this.context.queuedBatchImportIds.get(url);
        if (queued && queued.generation === generation) {
            this.context.queuedBatchImportIds.delete(url);
            this.context.emitCancelled(url, generation, queued.importId);
        }
    }

    async cancelFetch(url: string, importId?: number): Promise<void> {
        const normalizedUrl = url.trim();
        if (!normalizedUrl) return;
        const active = this.context.workerFetches.get(normalizedUrl);
        const liveActive = active && !active.isTerminal() ? active : undefined;
        const inFlight = this.context.inFlightFetches.get(normalizedUrl);
        const queuedInFlight =
            inFlight && inFlight.importId !== active?.importId
                ? inFlight
                : undefined;
        const queuedBatch = this.context.queuedBatchImportIds.get(normalizedUrl);
        const queuedEntry =
            importId !== undefined
                ? queuedBatch?.importId === importId
                    ? queuedBatch
                    : queuedInFlight?.importId === importId
                      ? queuedInFlight
                      : undefined
                : (queuedBatch ?? queuedInFlight);
        const queuedId = queuedEntry?.importId;
        if (importId !== undefined) {
            if (importId !== liveActive?.importId && importId !== queuedId)
                return;
        } else if (!liveActive && queuedId === undefined) {
            return;
        }
        const targetQueuedOnly =
            importId !== undefined
                ? importId === queuedId && importId !== liveActive?.importId
                : !liveActive ||
                  epgSourceRequestedGeneration(normalizedUrl) >
                      liveActive.generation;
        const previousGeneration = epgSourceGeneration(normalizedUrl);
        const pruneRetired = (
            retiredGeneration: number,
            preserveActiveInFlight: boolean
        ) => {
            if (
                inFlight &&
                inFlight.generation < retiredGeneration &&
                (!preserveActiveInFlight ||
                    inFlight.importId !== active?.importId)
            ) {
                inFlight.cancelQueued();
                this.context.inFlightFetches.delete(normalizedUrl);
            }
            const queued = this.context.queuedBatchImportIds.get(normalizedUrl);
            if (queued && queued.generation < retiredGeneration) {
                this.context.queuedBatchImportIds.delete(normalizedUrl);
            }
        };
        if (liveActive && !targetQueuedOnly) {
            if (!liveActive.claimCancel()) {
                await liveActive.promise.catch(() => undefined);
                return;
            }
            if (previousGeneration === liveActive.generation) {
                retireEpgSource(normalizedUrl, { cancelOnly: true });
            }
            pruneRetired(epgSourceGeneration(normalizedUrl), false);
            await liveActive.cancel();
            return;
        }
        const queuedGeneration = queuedEntry?.generation ?? previousGeneration;
        if (previousGeneration === queuedGeneration) {
            retireEpgSource(normalizedUrl, { cancelOnly: true });
        }
        pruneRetired(epgSourceGeneration(normalizedUrl), true);
        this.context.emitCancelled(
            normalizedUrl,
            queuedGeneration,
            importId ?? queuedId
        );
    }
}
