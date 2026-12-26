import { patchState } from '@ngrx/signals';
import { resetHostConnectivityGuard } from '@iptvnator/services/host-connectivity-reset';
import {
    hasCachedContentForScope,
    hydrateCachedContentForScope,
} from './with-content.cache';
import {
    getCredentialsFromStore,
    getPortalStore,
    hasPendingRestoreOrReadFailure,
    XtreamContentRuntime,
} from './with-content.context';
import { runContentInitialization } from './with-content.initialization';
import {
    clearCancelledPlaylistInitializationLock,
    resolveInitBlockReason,
    setCancelledPlaylistInitializationLock,
} from './with-content.state';

export async function retryContentInitialization(
    runtime: XtreamContentRuntime
): Promise<void> {
    // FIRST, before the status check below: that check is the
    // one request a tripped connectivity guard would fast-fail,
    // and its 'unavailable' verdict returns early — so a reset
    // placed any later would never run and this button would
    // silently do nothing for the guard's whole window.
    await resetHostConnectivityGuard(
        runtime.dataService,
        getCredentialsFromStore(runtime)?.credentials.serverUrl
    );

    const portalStatus =
        (await getPortalStore(runtime).checkPortalStatus?.()) ??
        getPortalStore(runtime).portalStatus?.() ??
        'unavailable';
    const blockReason = resolveInitBlockReason(portalStatus);
    const ctx = getCredentialsFromStore(runtime);
    const cacheScope = getPortalStore(runtime).selectedContentType?.() ?? null;

    if (blockReason) {
        if (
            ctx &&
            (await hasCachedContentForScope(
                runtime,
                ctx.playlistId,
                cacheScope
            ))
        ) {
            clearCancelledPlaylistInitializationLock(ctx.playlistId);
            await hydrateCachedContentForScope(runtime, cacheScope);
            return;
        }

        patchState(runtime.store, {
            contentInitBlockReason: blockReason,
        });
        return;
    }

    patchState(runtime.store, {
        contentInitBlockReason: null,
        isContentInitialized: false,
    });
    if (ctx) {
        clearCancelledPlaylistInitializationLock(ctx.playlistId);
    }

    await runContentInitialization(runtime, true);
}

export async function cancelImport(
    runtime: XtreamContentRuntime
): Promise<void> {
    const activeImportSessionId = runtime.store.activeImportSessionId();
    const activeImportOperationIds = runtime.store.activeImportOperationIds();

    if (!activeImportSessionId || runtime.store.isCancellingImport()) {
        return;
    }

    runtime.activeImportAbortController?.abort();
    patchState(runtime.store, {
        isCancellingImport: true,
        contentInitBlockReason: 'cancelled',
        activeImportContentType: null,
        activeImportCurrentCount: 0,
        activeImportTotalCount: 0,
        activeImportSessionId: null,
    });
    const ctx = getCredentialsFromStore(runtime);
    if (ctx) {
        setCancelledPlaylistInitializationLock(ctx.playlistId);
    }

    await runtime.xtreamApiService.cancelSession(activeImportSessionId);

    await Promise.all(
        activeImportOperationIds.map((operationId) =>
            runtime.databaseService.cancelOperation(operationId)
        )
    );
}

/** Syncs the restore gate with the parked state; true while blocked. */
export function reconcilePendingRestoreBlock(
    runtime: XtreamContentRuntime
): boolean {
    const ctx = getCredentialsFromStore(runtime);
    if (!ctx) {
        return false;
    }

    const isBlocked = hasPendingRestoreOrReadFailure(runtime, ctx.playlistId);
    patchState(runtime.store, (state) => ({
        isPendingRestoreBlocked: isBlocked,
        contentInitBlockReason:
            isBlocked && !state.activeImportSessionId
                ? (state.contentInitBlockReason ?? 'error')
                : state.contentInitBlockReason,
    }));
    return isBlocked;
}
