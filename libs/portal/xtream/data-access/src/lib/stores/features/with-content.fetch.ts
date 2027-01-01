import { patchState } from '@ngrx/signals';
import {
    XtreamLiveStream,
    XtreamSerieItem,
    XtreamVodStream,
} from '@iptvnator/shared/interfaces';
import {
    measureRendererPerformancePhase,
    RENDERER_PERFORMANCE_PHASE,
} from '@iptvnator/shared/logging';
import { isDbAbortError } from '@iptvnator/services';
import { XtreamAccountNotActiveError } from '../../data-sources/xtream-data-source.interface';
import { ContentType } from '../../xtream-state';
import {
    afterCatalogHeadPaint,
    publishCatalogHead,
} from './with-content.catalog-head';
import {
    getCredentialsFromStore,
    isEnabled,
    throwIfImportCancelled,
    updateContentTypeLoadState,
    XtreamContentRuntime,
} from './with-content.context';
import {
    publishTypedImportPhase,
    registerImportOperation,
    setActiveImportProgress,
    setImportStatus,
    trackImportEvent,
} from './with-content.import-tracking';
import {
    openSectionFirst,
    PUBLISH_PHASE,
    toStreamType,
} from './with-content.state';

/** Cancellation and an inactive account are outcomes, not faults. */
const isQuietImportError = (error: unknown): boolean =>
    isDbAbortError(error) || error instanceof XtreamAccountNotActiveError;

export async function fetchAllCategories(
    runtime: XtreamContentRuntime,
    options?: {
        sessionId?: string;
        signal?: AbortSignal;
    }
): Promise<void> {
    const ctx = getCredentialsFromStore(runtime);
    if (!ctx) return;

    patchState(runtime.store, { isLoadingCategories: true });

    try {
        const requests = runtime.importTypes.map((type) =>
            runtime.dataSource.getCategories(
                ctx.playlistId,
                ctx.credentials,
                type,
                {
                    sessionId: options?.sessionId,
                    signal: options?.signal,
                    beforeRemote: runtime.beforeRemote,
                    onPhaseChange: publishTypedImportPhase(
                        runtime,
                        type,
                        options?.sessionId,
                        options?.signal
                    ),
                }
            )
        );
        const [live, vod, series] = await Promise.all(requests).catch(
            async (error: unknown) => {
                if (
                    options?.sessionId &&
                    runtime.store.activeImportSessionId() === options.sessionId
                ) {
                    runtime.activeImportAbortController?.abort();
                    await runtime.xtreamApiService.cancelSession(
                        options.sessionId
                    );
                }
                // Cleanup waits for every category writer in this session.
                await Promise.all(
                    requests.map((request) => request.catch(() => undefined))
                );
                throw error;
            }
        );
        throwIfImportCancelled(runtime, options?.sessionId);

        // This span ends after synchronous store publication;
        // the renderer probe owns paint observation.
        measureRendererPerformancePhase(
            RENDERER_PERFORMANCE_PHASE.XTREAM_PUBLISH_CATEGORIES,
            () =>
                patchState(runtime.store, {
                    liveCategories: runtime.reloadAfterInitialization
                        ? []
                        : live,
                    vodCategories: runtime.reloadAfterInitialization ? [] : vod,
                    vodCategoriesPlaylistId: ctx.playlistId,
                    serialCategories: runtime.reloadAfterInitialization
                        ? []
                        : series,
                    isLoadingCategories: false,
                }),
            () => ({
                items: live.length + vod.length + series.length,
            })
        );
    } catch (error) {
        if (!isQuietImportError(error)) {
            runtime.logger.error('Error fetching categories', error);
        }
        patchState(runtime.store, { isLoadingCategories: false });
        throw error;
    }
}

export async function fetchAllContent(
    runtime: XtreamContentRuntime,
    options?: {
        importSessionId?: string;
        sessionId?: string;
        signal?: AbortSignal;
        completedTypes?: Set<ContentType>;
    }
): Promise<void> {
    const ctx = getCredentialsFromStore(runtime);
    if (!ctx) return;

    patchState(runtime.store, { isLoadingContent: true });

    // Track combined progress across all content types
    let totalItems = 0;
    let importedItems = 0;

    const onTotal = (count: number) => {
        totalItems += count;
        patchState(runtime.store, {
            itemsToImport: totalItems,
            activeImportTotalCount: count,
        });
    };

    const onProgress = (count: number) => {
        importedItems += count;
        patchState(runtime.store, (state) => ({
            importCount: importedItems,
            activeImportCurrentCount: state.activeImportCurrentCount + count,
        }));
    };

    try {
        for (const type of openSectionFirst(
            runtime.importTypes,
            runtime.firstType
        )) {
            throwIfImportCancelled(runtime, options?.importSessionId);
            if (!isEnabled(runtime, type)) continue;
            if (await publishCatalogHead(runtime, ctx.playlistId, type)) {
                await afterCatalogHeadPaint();
                throwIfImportCancelled(runtime, options?.importSessionId);
            }
            setActiveImportProgress(runtime, type);
            const operationId =
                runtime.databaseService.createOperationId('db-save-content');
            registerImportOperation(runtime, operationId);
            const content = await runtime.dataSource.getContent(
                ctx.playlistId,
                ctx.credentials,
                toStreamType(type),
                onProgress,
                onTotal,
                {
                    operationId,
                    sessionId: options?.sessionId,
                    signal: options?.signal,
                    beforeRemote: runtime.beforeRemote,
                    onEvent: (event) => {
                        if (
                            !options?.importSessionId ||
                            runtime.store.activeImportSessionId() ===
                                options.importSessionId
                        )
                            trackImportEvent(runtime, event);
                    },
                    onPhaseChange: publishTypedImportPhase(
                        runtime,
                        type,
                        options?.sessionId,
                        options?.signal
                    ),
                }
            );
            throwIfImportCancelled(runtime, options?.importSessionId);
            await setImportStatus(runtime, ctx.playlistId, type, 'completed');
            options?.completedTypes?.add(type);
            publishImportedContent(runtime, type, content, ctx.playlistId);
            updateContentTypeLoadState(runtime, type, 'ready');
        }
        patchState(runtime.store, { isLoadingContent: false });
    } catch (error) {
        if (!isQuietImportError(error)) {
            runtime.logger.error('Error fetching content', error);
        }
        patchState(runtime.store, { isLoadingContent: false });
        throw error;
    }
}

function publishImportedContent(
    runtime: XtreamContentRuntime,
    type: ContentType,
    content: unknown[],
    playlistId: string
): void {
    const phase = PUBLISH_PHASE[type];
    measureRendererPerformancePhase(
        phase,
        () => {
            switch (type) {
                case 'live':
                    patchState(runtime.store, {
                        liveStreams: runtime.reloadAfterInitialization
                            ? []
                            : (content as XtreamLiveStream[]),
                    });
                    break;
                case 'vod':
                    patchState(runtime.store, {
                        vodStreams: runtime.reloadAfterInitialization
                            ? []
                            : (content as XtreamVodStream[]),
                        vodStreamsPlaylistId: playlistId,
                        catalogHead: null,
                    });
                    break;
                case 'series':
                    patchState(runtime.store, {
                        serialStreams: runtime.reloadAfterInitialization
                            ? []
                            : (content as XtreamSerieItem[]),
                        catalogHead: null,
                    });
            }
        },
        () => ({ items: content.length })
    );
}
