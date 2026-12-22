import { computed } from '@angular/core';
import {
    patchState,
    signalStoreFeature,
    withComputed,
    withMethods,
    withState,
} from '@ngrx/signals';
import { createLogger } from '@iptvnator/portal/shared/util/logger';
import {
    ContentType,
    XtreamCachedContentScope,
    XtreamContentInitBlockReason,
} from '../../xtream-state';
import {
    hasCachedContentForScope,
    hydrateCachedContentForScope,
    isCachedContentScopeReady,
} from './with-content.cache';
import {
    createXtreamContentRuntime,
    getCredentialsFromStore,
    hasPendingRestoreOrReadFailure,
    markContentScopeLoading,
} from './with-content.context';
import { fetchAllCategories, fetchAllContent } from './with-content.fetch';
import { initializeContent } from './with-content.initialization';
import {
    reloadCachedContent,
    reloadCategories,
    reloadLiveCatalog,
    withholdCatalog,
} from './with-content.reload';
import {
    cancelImport,
    reconcilePendingRestoreBlock,
    retryContentInitialization,
} from './with-content.retry';
import { ContentState, initialContentState } from './with-content.state';

export type { ContentState } from './with-content.state';

/**
 * Content feature store for managing Xtream categories and streams.
 * Handles:
 * - Fetching categories (live, vod, series)
 * - Fetching content/streams (live, movies, series)
 * - Import progress tracking
 *
 * The work lives in the with-content.* files next to this one; they
 * share one runtime object (services and import bookkeeping) per store.
 */
export function withContent() {
    const logger = createLogger('withContent');

    return signalStoreFeature(
        withState<ContentState>(initialContentState),

        withComputed((store) => ({
            /**
             * Get categories by content type
             */
            getCategoriesByType: computed(() => {
                return (type: ContentType) => {
                    switch (type) {
                        case 'live':
                            return store.liveCategories();
                        case 'vod':
                            return store.vodCategories();
                        case 'series':
                            return store.serialCategories();
                    }
                };
            }),

            /**
             * Get streams/content by type
             */
            getContentByType: computed(() => {
                return (type: ContentType) => {
                    switch (type) {
                        case 'live':
                            return store.liveStreams();
                        case 'vod':
                            return store.vodStreams();
                        case 'series':
                            return store.serialStreams();
                    }
                };
            }),

            /**
             * Get import count
             */
            getImportCount: computed(() => store.importCount()),

            /**
             * Check if content is being imported
             */
            isContentImporting: computed(() => store.isImporting()),

            /**
             * Current import phase label key source
             */
            currentImportPhase: computed(() => store.importPhase()),

            /**
             * Content cannot load (or a restore is still pending), so the
             * content gate shows an error view instead of the route.
             */
            isContentBlocked: computed(
                () =>
                    !!store.contentInitBlockReason() ||
                    store.isPendingRestoreBlocked()
            ),

            /**
             * Blocked only because a refresh parked user data that is replayed
             * after its replacement import; nothing has failed. Covers the gap
             * after the route prepared loading, before the session starts.
             */
            isAwaitingRestoreImport: computed(
                () =>
                    !store.contentInitBlockReason() &&
                    store.isPendingRestoreBlocked() &&
                    (store.isLoadingContent() ||
                        !!store.activeImportSessionId())
            ),
        })),

        withMethods((store) => {
            const runtime = createXtreamContentRuntime(store, logger);
            runtime.reloadCatalog = async (shouldPublish) => {
                await reloadCategories(runtime, shouldPublish);
                await reloadCachedContent(runtime, shouldPublish);
            };

            return {
                setContentInitBlockReason(
                    reason: XtreamContentInitBlockReason | null
                ): void {
                    patchState(store, (state) => ({
                        contentInitBlockReason:
                            reason === null &&
                            state.contentInitBlockReason === 'cancelled'
                                ? state.contentInitBlockReason
                                : reason,
                    }));
                },

                /** Fetch all categories in parallel */
                fetchAllCategories: (options?: {
                    sessionId?: string;
                    signal?: AbortSignal;
                }): Promise<void> => fetchAllCategories(runtime, options),

                /** Fetch all content/streams with shared progress tracking */
                fetchAllContent: (options?: {
                    importSessionId?: string;
                    sessionId?: string;
                    signal?: AbortSignal;
                    completedTypes?: Set<ContentType>;
                }): Promise<void> => fetchAllContent(runtime, options),

                /**
                 * Initialize content (fetch categories and content).
                 * `firstType` is the section on screen; it is read first.
                 */
                initializeContent: (
                    type?: ContentType,
                    accountActive?: Promise<boolean>
                ): Promise<void> =>
                    initializeContent(runtime, type, accountActive),

                reconcilePendingRestoreBlock: (): boolean =>
                    reconcilePendingRestoreBlock(runtime),

                async hasUsableOfflineCache(
                    scope?: XtreamCachedContentScope | null
                ): Promise<boolean> {
                    const ctx = getCredentialsFromStore(runtime);
                    if (!ctx) {
                        return false;
                    }

                    return hasCachedContentForScope(
                        runtime,
                        ctx.playlistId,
                        scope
                    );
                },

                prepareContentLoading(
                    scope?: XtreamCachedContentScope | null
                ): void {
                    markContentScopeLoading(runtime, scope);
                },

                isCachedContentScopeReady(
                    scope?: XtreamCachedContentScope | null
                ): boolean {
                    const ctx = getCredentialsFromStore(runtime);
                    return (
                        (!ctx ||
                            !hasPendingRestoreOrReadFailure(
                                runtime,
                                ctx.playlistId
                            )) &&
                        isCachedContentScopeReady(runtime, scope)
                    );
                },

                async hydrateCachedContent(
                    scope?: XtreamCachedContentScope | null
                ): Promise<void> {
                    await hydrateCachedContentForScope(runtime, scope);
                },

                retryContentInitialization: (): Promise<void> =>
                    retryContentInitialization(runtime),

                cancelImport: (): Promise<void> => cancelImport(runtime),

                /** Empties every catalog list at once (parental relock). */
                withholdCatalog: (): void => withholdCatalog(runtime),

                reloadLiveCatalog: (playlistId: string): Promise<boolean> =>
                    reloadLiveCatalog(runtime, playlistId),

                /** Reload categories from the data source (lock changes). */
                reloadCategories: (
                    shouldPublish: () => boolean = () => true
                ): Promise<void> => reloadCategories(runtime, shouldPublish),

                /** Re-reads the imported streams (lock changes). */
                reloadCachedContent: (
                    shouldPublish: () => boolean = () => true
                ): Promise<void> => reloadCachedContent(runtime, shouldPublish),

                /**
                 * Update import progress
                 */
                setImportProgress(count: number, total?: number): void {
                    const updates: Partial<ContentState> = {
                        importCount: count,
                    };
                    if (total !== undefined) {
                        updates.itemsToImport = total;
                    }
                    patchState(store, updates);
                },

                /**
                 * Reset content state
                 */
                resetContent(): void {
                    runtime.activeImportAbortController?.abort();
                    runtime.cachedHydrationGeneration += 1;
                    runtime.activeCachedHydrationPromises.clear();
                    patchState(store, initialContentState);
                },
            };
        })
    );
}
