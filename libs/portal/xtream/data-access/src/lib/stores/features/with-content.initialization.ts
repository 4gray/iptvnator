import { patchState } from '@ngrx/signals';
import {
    measureRendererPerformancePhase,
    RENDERER_PERFORMANCE_PHASE,
} from '@iptvnator/shared/logging';
import { isDbAbortError } from '@iptvnator/services';
import { XtreamAccountNotActiveError } from '../../data-sources/xtream-data-source.interface';
import { ContentType } from '../../xtream-state';
import {
    getCredentialsFromStore,
    getPortalStore,
    hasPendingRestoreOrReadFailure,
    isEnabled,
    runDeferredReload,
    StoreCredentials,
    throwIfImportCancelled,
    XtreamContentRuntime,
} from './with-content.context';
import { fetchAllCategories, fetchAllContent } from './with-content.fetch';
import {
    finalizePendingContentLoadStates,
    registerImportOperation,
    trackImportEvent,
} from './with-content.import-tracking';
import {
    clearCancelledPlaylistInitializationLock,
    hasCancelledPlaylistInitializationLock,
    resolveInitBlockReason,
} from './with-content.state';

type RestoreSnapshot = ReturnType<
    XtreamContentRuntime['pendingRestoreService']['getSnapshotOrThrow']
>;

/** Runs one initialization at a time; later callers share it. */
export function runContentInitialization(
    runtime: XtreamContentRuntime,
    ignoreBlockedState = false
): Promise<void> {
    if (runtime.activeInitializationPromise) {
        return runtime.activeInitializationPromise;
    }

    // Deletion and refreshes wait for the import's writes.
    const playlistId = getCredentialsFromStore(runtime)?.playlistId;
    const release = playlistId
        ? runtime.sourceActivity.begin([playlistId])
        : undefined;
    const initializationPromise = executeContentInitialization(
        runtime,
        ignoreBlockedState
    ).finally(() => {
        release?.();
        if (runtime.activeInitializationPromise === initializationPromise) {
            runtime.activeInitializationPromise = null;
        }
    });

    runtime.activeInitializationPromise = initializationPromise;
    return initializationPromise;
}

/**
 * `firstType` is the section on screen; it is read first. With
 * `accountActive` the run starts ahead of the account check: saved rows are
 * read at once, anything remote waits for the answer and is refused when it
 * is false.
 */
export async function initializeContent(
    runtime: XtreamContentRuntime,
    firstType?: ContentType,
    accountActive?: Promise<boolean>
): Promise<void> {
    runtime.firstType = firstType;
    if (!accountActive) return runContentInitialization(runtime);
    // Without a saved catalog every read is remote.
    if (!runtime.usesSqlite && !(await accountActive)) return;
    const gate = async () => {
        if (!(await accountActive)) throw new XtreamAccountNotActiveError();
    };
    runtime.beforeRemote = gate;
    try {
        await runContentInitialization(runtime);
    } finally {
        if (runtime.beforeRemote === gate) runtime.beforeRemote = undefined;
    }
}

async function executeContentInitialization(
    runtime: XtreamContentRuntime,
    ignoreBlockedState: boolean
): Promise<void> {
    const ctx = getCredentialsFromStore(runtime);
    if (!ctx) return;
    const importSessionId = startImportSession(
        runtime,
        ctx,
        ignoreBlockedState
    );
    if (!importSessionId) return;

    const importController = new AbortController();
    runtime.activeImportAbortController = importController;
    const completedTypes = new Set<ContentType>();

    try {
        await importCatalog(
            runtime,
            ctx,
            importSessionId,
            importController,
            completedTypes
        );
    } catch (error) {
        await handleInitializationError(runtime, ctx, error, completedTypes);
    } finally {
        finishImportSession(runtime, importController);
    }
}

/** Opens an import session, or answers null when none may start now. */
function startImportSession(
    runtime: XtreamContentRuntime,
    ctx: StoreCredentials,
    ignoreBlockedState: boolean
): string | null {
    const { store } = runtime;
    if (
        !ignoreBlockedState &&
        hasCancelledPlaylistInitializationLock(ctx.playlistId)
    ) {
        patchState(store, {
            contentInitBlockReason: 'cancelled',
        });
        return null;
    }

    // Skip duplicate route-session triggers while initialization is
    // already running. The workspace session currently syncs from
    // multiple entry points during bootstrap, and without this guard
    // Electron can duplicate the same Xtream load work.
    if (
        (!ignoreBlockedState && store.contentInitBlockReason()) ||
        store.isCancellingImport() ||
        store.isContentInitialized() ||
        store.activeImportSessionId()
    ) {
        return null;
    }

    const importSessionId = runtime.databaseService.createOperationId(
        'xtream-import-session'
    );
    runtime.sessionRemoteWorkTypes.clear();
    patchState(store, {
        isImporting: false,
        isCancellingImport: false,
        importCount: 0,
        importPhase: null,
        itemsToImport: 0,
        activeImportContentType: null,
        activeImportCurrentCount: 0,
        activeImportTotalCount: 0,
        activeImportSessionId: importSessionId,
        activeImportOperationIds: [],
        catalogHead: null,
        contentLoadStateByType: {
            live: isEnabled(runtime, 'live') ? 'loading' : 'ready',
            vod: isEnabled(runtime, 'vod') ? 'loading' : 'ready',
            series: isEnabled(runtime, 'series') ? 'loading' : 'ready',
        },
    });
    return importSessionId;
}

async function importCatalog(
    runtime: XtreamContentRuntime,
    ctx: StoreCredentials,
    importSessionId: string,
    importController: AbortController,
    completedTypes: Set<ContentType>
): Promise<void> {
    const { store, pendingRestoreService, usesSqlite } = runtime;
    // Capture parked state before publishing any imported
    // content. A retry may load each type from the DB without
    // emitting an import phase, so the store-owned gate is what
    // prevents source-pin edits until replay is consumed.
    const initialRestoreSnapshot = pendingRestoreService.getSnapshotOrThrow(
        ctx.playlistId
    );
    patchState(store, {
        isPendingRestoreBlocked: initialRestoreSnapshot !== null,
    });

    // Legacy favorites become durable before any network request,
    // even if the provider stays offline through this import.
    if (initialRestoreSnapshot) {
        await runtime.dataSource.restoreFavoriteSnapshots?.(
            ctx.playlistId,
            initialRestoreSnapshot.state
        );
        throwIfImportCancelled(runtime, importSessionId);
    }

    const restore = () =>
        applyPendingRestore(
            runtime,
            ctx,
            initialRestoreSnapshot,
            importSessionId
        );

    // Browser visibility is part of the first catalog read.
    // SQLite replay waits until the imported rows exist.
    if (!usesSqlite) await restore();

    // Electron content persistence maps remote category IDs
    // to internal DB category rows, so categories must exist
    // before content import starts.
    await fetchAllCategories(runtime, {
        sessionId: importSessionId,
        signal: importController.signal,
    });
    throwIfImportCancelled(runtime, importSessionId);
    await fetchAllContent(runtime, {
        importSessionId,
        sessionId: importSessionId,
        signal: importController.signal,
        completedTypes,
    });
    throwIfImportCancelled(runtime, importSessionId);

    // Only the revision captured before import belongs to this
    // content generation. A newer revision may come from a
    // refresh that has deleted the catalog and must remain
    // parked until its own replacement import completes.
    const currentRestoreSnapshot = pendingRestoreService.getSnapshotOrThrow(
        ctx.playlistId
    );
    patchState(store, {
        isPendingRestoreBlocked: currentRestoreSnapshot !== null,
    });

    if (usesSqlite) await restore();

    const isRestoreStillPending = hasPendingRestoreOrReadFailure(
        runtime,
        ctx.playlistId
    );
    patchState(store, {
        isPendingRestoreBlocked: isRestoreStillPending,
    });
    if (isRestoreStillPending) {
        return;
    }

    throwIfImportCancelled(runtime, importSessionId);

    // Mark as initialized so next routings won't re-trigger it
    clearCancelledPlaylistInitializationLock(ctx.playlistId);
    patchState(store, {
        isContentInitialized: true,
        contentInitBlockReason: null,
    });
    // A lock change during the hydration withheld the rows
    // it published; read them again under the current lock.
    await runDeferredReload(runtime);
}

async function applyPendingRestore(
    runtime: XtreamContentRuntime,
    ctx: StoreCredentials,
    initialRestoreSnapshot: RestoreSnapshot,
    importSessionId: string
): Promise<void> {
    if (!initialRestoreSnapshot) return;
    try {
        throwIfImportCancelled(runtime, importSessionId);
        const restoreOperationId =
            runtime.databaseService.createOperationId('xtream-restore');
        registerImportOperation(runtime, restoreOperationId);
        patchState(runtime.store, {
            importPhase: 'restoring-favorites',
        });
        const restoreResult =
            await runtime.pendingRestoreService.applyAndConsume(
                ctx.playlistId,
                initialRestoreSnapshot,
                async (pendingState) => {
                    throwIfImportCancelled(runtime, importSessionId);
                    await runtime.dataSource.restoreUserData(
                        ctx.playlistId,
                        pendingState,
                        {
                            onEvent: (event) =>
                                trackImportEvent(runtime, event),
                            operationId: restoreOperationId,
                        }
                    );
                    throwIfImportCancelled(runtime, importSessionId);
                }
            );
        if (restoreResult === 'consume-failed') {
            throw new Error(
                `Clearing pending restore state for "${ctx.playlistId}" failed.`
            );
        }
    } catch (err) {
        throwIfImportCancelled(runtime, importSessionId);

        if (!isDbAbortError(err)) {
            runtime.logger.error('Error restoring user data', err);
        }

        throw err;
    }
}

async function handleInitializationError(
    runtime: XtreamContentRuntime,
    ctx: StoreCredentials,
    error: unknown,
    completedTypes: Set<ContentType>
): Promise<void> {
    const { store } = runtime;
    if (store.isImporting() && runtime.usesSqlite) {
        const { finalizePendingImportTypes } =
            await import('./xtream-import-failure');
        await finalizePendingImportTypes(
            runtime.databaseService,
            ctx.playlistId,
            runtime.importTypes,
            completedTypes,
            runtime.sessionRemoteWorkTypes,
            isDbAbortError(error) ? 'cancelled' : 'failed'
        );
    }

    finalizePendingContentLoadStates(
        runtime,
        completedTypes,
        isDbAbortError(error) ? 'idle' : 'error'
    );

    if (isDbAbortError(error)) {
        patchState(store, (state) => ({
            contentInitBlockReason: state.contentInitBlockReason ?? 'cancelled',
        }));
    } else {
        const requestBlockReason =
            error instanceof Error &&
            'code' in error &&
            error.code === 'PROVIDER_RESPONSE_TOO_LARGE'
                ? 'response-too-large'
                : 'error';
        patchState(store, {
            contentInitBlockReason:
                resolveInitBlockReason(
                    getPortalStore(runtime).portalStatus?.()
                ) ?? requestBlockReason,
        });
        if (!(error instanceof XtreamAccountNotActiveError)) {
            runtime.logger.error('Error initializing content', error);
        }
    }
}

function finishImportSession(
    runtime: XtreamContentRuntime,
    importController: AbortController
): void {
    const { store } = runtime;
    importController.abort();
    if (runtime.activeImportAbortController === importController) {
        runtime.activeImportAbortController = null;
    }
    measureRendererPerformancePhase(
        RENDERER_PERFORMANCE_PHASE.XTREAM_IMPORT_TERMINAL,
        () =>
            patchState(store, {
                isImporting: false,
                isCancellingImport: false,
                importCount: 0,
                importPhase: null,
                itemsToImport: 0,
                activeImportContentType: null,
                activeImportCurrentCount: 0,
                activeImportTotalCount: 0,
                activeImportSessionId: null,
                activeImportOperationIds: [],
            }),
        () => ({
            items:
                store.liveStreams().length +
                store.vodStreams().length +
                store.serialStreams().length,
        })
    );
}
