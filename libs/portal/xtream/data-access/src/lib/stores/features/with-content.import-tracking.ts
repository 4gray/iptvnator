import { patchState } from '@ngrx/signals';
import { DbOperationEvent, XtreamImportStatus } from '@iptvnator/services';
import { ContentType, XtreamContentLoadState } from '../../xtream-state';
import { isEnabled, XtreamContentRuntime } from './with-content.context';

export function setActiveImportProgress(
    runtime: XtreamContentRuntime,
    type: ContentType | null,
    current = 0,
    total = 0
): void {
    patchState(runtime.store, {
        activeImportContentType: type,
        activeImportCurrentCount: current,
        activeImportTotalCount: total,
    });
}

function publishImportPhase(
    runtime: XtreamContentRuntime,
    phase: string
): void {
    patchState(runtime.store, (state) => ({
        // 'loading-cached' is a read-only presentation phase. It
        // must not mark a real import as started: the error path
        // gates cache cleanup on isImporting, so flagging a warm
        // DB read would let a cancellation wipe the healthy
        // cached catalog and force a full provider redownload.
        isImporting: state.isImporting || phase !== 'loading-cached',
        importPhase: phase,
    }));
}

export const publishTypedImportPhase =
    (
        runtime: XtreamContentRuntime,
        type: ContentType,
        sessionId?: string,
        signal?: AbortSignal
    ) =>
    (phase: string): void => {
        if (
            signal?.aborted ||
            (sessionId && runtime.store.activeImportSessionId() !== sessionId)
        )
            return;
        if (phase !== 'loading-cached') {
            runtime.sessionRemoteWorkTypes.add(type);
        }
        publishImportPhase(runtime, phase);
    };

export function trackImportEvent(
    runtime: XtreamContentRuntime,
    event: DbOperationEvent
): void {
    const operationId = event.operationId;

    if (
        runtime.store.contentInitBlockReason() === 'cancelled' &&
        event.status !== 'cancelled' &&
        event.status !== 'error' &&
        event.status !== 'completed'
    ) {
        return;
    }

    if (event.status === 'started' || event.status === 'progress') {
        patchState(runtime.store, (state) => ({
            isImporting: true,
            importPhase: event.phase ?? state.importPhase,
        }));
    }

    patchState(runtime.store, (state) => ({
        importPhase: event.phase ?? state.importPhase,
        activeImportOperationIds:
            operationId == null
                ? state.activeImportOperationIds
                : event.status === 'completed' ||
                    event.status === 'cancelled' ||
                    event.status === 'error'
                  ? state.activeImportOperationIds.filter(
                        (id) => id !== operationId
                    )
                  : state.activeImportOperationIds.includes(operationId)
                    ? state.activeImportOperationIds
                    : [...state.activeImportOperationIds, operationId],
        isCancellingImport: state.isCancellingImport,
    }));

    if (
        event.operation === 'save-content' &&
        runtime.store.activeImportContentType()
    ) {
        // A save event proves this type is writing remote data,
        // independent of the loading phase that preceded it.
        const activeType = runtime.store.activeImportContentType();
        if (activeType) {
            runtime.sessionRemoteWorkTypes.add(activeType);
        }
        patchState(runtime.store, (state) => ({
            activeImportCurrentCount:
                event.current ?? state.activeImportCurrentCount,
            activeImportTotalCount: event.total ?? state.activeImportTotalCount,
        }));
    }
}

export function registerImportOperation(
    runtime: XtreamContentRuntime,
    operationId: string
): void {
    patchState(runtime.store, (state) => ({
        activeImportOperationIds: state.activeImportOperationIds.includes(
            operationId
        )
            ? state.activeImportOperationIds
            : [...state.activeImportOperationIds, operationId],
    }));
}

export async function setImportStatus(
    runtime: XtreamContentRuntime,
    playlistId: string,
    type: ContentType,
    status: XtreamImportStatus
): Promise<void> {
    if (!runtime.usesSqlite) return;
    const importType = type === 'vod' ? 'movie' : type;
    const saved = await runtime.databaseService.setXtreamImportStatus(
        playlistId,
        importType,
        status
    );
    if (!saved && status === 'completed') {
        throw new Error('Could not persist catalog completion status.');
    }
}

export function finalizePendingContentLoadStates(
    runtime: XtreamContentRuntime,
    completedTypes: Set<ContentType>,
    loadState: XtreamContentLoadState
): void {
    patchState(runtime.store, (state) => {
        const nextLoadStates = {
            ...state.contentLoadStateByType,
        };

        for (const type of runtime.importTypes) {
            if (!isEnabled(runtime, type) || completedTypes.has(type)) {
                continue;
            }

            nextLoadStates[type] = loadState;
        }

        return {
            contentLoadStateByType: nextLoadStates,
        };
    });
}
