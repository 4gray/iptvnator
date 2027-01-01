import { patchState } from '@ngrx/signals';
import {
    XtreamLiveStream,
    XtreamSerieItem,
    XtreamVodStream,
} from '@iptvnator/shared/interfaces';
import { IXtreamDataSource } from '../../data-sources/xtream-data-source.interface';
import {
    ContentType,
    XtreamCachedContentScope,
    XtreamContentInitBlockReason,
} from '../../xtream-state';
import {
    getCredentialsFromStore,
    getPortalStore,
    getTypesForCacheScope,
    hasPendingRestoreOrReadFailure,
    isEnabled,
    markContentScopeLoading,
    runDeferredReload,
    XtreamContentRuntime,
} from './with-content.context';
import {
    asCachedContent,
    ContentState,
    toDbCategoryType,
    toStreamType,
} from './with-content.state';

const getCachedHydrationKey = (
    playlistId: string,
    scope?: XtreamCachedContentScope | null
): string => `${playlistId}:${scope ?? 'all'}`;

async function hasCachedContentForType(
    runtime: XtreamContentRuntime,
    playlistId: string,
    type: ContentType
): Promise<boolean> {
    const [hasCategories, hasContent] = await Promise.all([
        runtime.dataSource.hasCategories(playlistId, toDbCategoryType(type)),
        runtime.dataSource.hasContent(playlistId, toStreamType(type)),
    ]);

    return hasCategories && hasContent;
}

export async function hasCachedContentForScope(
    runtime: XtreamContentRuntime,
    playlistId: string,
    scope?: XtreamCachedContentScope | null
): Promise<boolean> {
    if (hasPendingRestoreOrReadFailure(runtime, playlistId)) {
        return false;
    }

    const types = getTypesForCacheScope(runtime, scope);
    if (types.length === 0)
        return runtime.importTypes.every((type) => !isEnabled(runtime, type));

    if (scope === 'search' || scope === 'recently-added' || !scope) {
        const checks = await Promise.all(
            types.map((type) =>
                runtime.dataSource.hasContent(playlistId, toStreamType(type))
            )
        );
        return (
            checks.some(Boolean) &&
            !hasPendingRestoreOrReadFailure(runtime, playlistId)
        );
    }

    return (
        (await hasCachedContentForType(runtime, playlistId, scope)) &&
        !hasPendingRestoreOrReadFailure(runtime, playlistId)
    );
}

export function isCurrentCachedHydrationContext(
    runtime: XtreamContentRuntime,
    playlistId: string,
    generation: number
): boolean {
    if (runtime.cachedHydrationGeneration !== generation) {
        return false;
    }

    const storeAny = getPortalStore(runtime);
    const currentPlaylist = storeAny.currentPlaylist?.();
    const currentPlaylistId = storeAny.playlistId?.();

    return (
        currentPlaylistId === playlistId &&
        (!currentPlaylist?.id || currentPlaylist.id === playlistId)
    );
}

export function isCachedContentScopeReady(
    runtime: XtreamContentRuntime,
    scope?: XtreamCachedContentScope | null
): boolean {
    const types = getTypesForCacheScope(runtime, scope);
    const loadStates = runtime.store.contentLoadStateByType();
    return types.every((type) => loadStates[type] === 'ready');
}

function blockCacheForPendingRestore(
    runtime: XtreamContentRuntime,
    playlistId: string,
    scope?: XtreamCachedContentScope | null
): boolean {
    if (!hasPendingRestoreOrReadFailure(runtime, playlistId)) {
        return false;
    }

    patchState(runtime.store, (state) => {
        const nextLoadStates = {
            ...state.contentLoadStateByType,
        };
        for (const type of getTypesForCacheScope(runtime, scope)) {
            nextLoadStates[type] = 'error';
        }

        return {
            isLoadingCategories: false,
            isLoadingContent: false,
            isContentInitialized: false,
            isPendingRestoreBlocked: true,
            contentInitBlockReason: state.contentInitBlockReason ?? 'error',
            contentLoadStateByType: nextLoadStates,
        };
    });
    return true;
}

type CachedEntry = {
    type: ContentType;
    categories: Awaited<ReturnType<IXtreamDataSource['getCachedCategories']>>;
    content: Awaited<ReturnType<IXtreamDataSource['getCachedContent']>>;
};

function publishCachedEntries(
    runtime: XtreamContentRuntime,
    playlistId: string,
    cachedEntries: CachedEntry[]
): void {
    patchState(runtime.store, (state) => {
        const nextLoadStates = {
            ...state.contentLoadStateByType,
        };
        const updates: Partial<ContentState> = {
            isLoadingCategories: false,
            isLoadingContent: false,
            isImporting: false,
            isContentInitialized: true,
            isPendingRestoreBlocked: false,
            contentInitBlockReason: null,
        };

        for (const entry of cachedEntries) {
            nextLoadStates[entry.type] = 'ready';

            switch (entry.type) {
                case 'live':
                    updates.liveCategories = entry.categories;
                    updates.liveStreams = asCachedContent<XtreamLiveStream>(
                        entry.content
                    );
                    break;
                case 'vod':
                    updates.vodCategories = entry.categories;
                    updates.vodCategoriesPlaylistId = playlistId;
                    updates.vodStreams = asCachedContent<XtreamVodStream>(
                        entry.content
                    );
                    updates.vodStreamsPlaylistId = playlistId;
                    break;
                case 'series':
                    updates.serialCategories = entry.categories;
                    updates.serialStreams = asCachedContent<XtreamSerieItem>(
                        entry.content
                    );
                    break;
            }
        }

        updates.contentLoadStateByType = nextLoadStates;
        if (runtime.reloadAfterInitialization) {
            // Read before the lock changed; the deferred reload
            // below publishes the filtered rows instead.
            for (const key of [
                'liveCategories',
                'vodCategories',
                'serialCategories',
                'liveStreams',
                'vodStreams',
                'serialStreams',
            ] as const) {
                if (key in updates) {
                    updates[key] = [];
                }
            }
        }
        return updates;
    });
}

async function executeCachedContentHydration(
    runtime: XtreamContentRuntime,
    playlistId: string,
    scope: XtreamCachedContentScope | null | undefined,
    generation: number
): Promise<void> {
    const types = getTypesForCacheScope(runtime, scope);
    markContentScopeLoading(runtime, scope, {
        preserveInitialized: runtime.store.isContentInitialized(),
    });

    let cachedEntries: CachedEntry[];

    try {
        cachedEntries = await Promise.all(
            types.map(async (type) => {
                const [categories, content] = await Promise.all([
                    runtime.dataSource.getCachedCategories(playlistId, type),
                    runtime.dataSource.getCachedContent(
                        playlistId,
                        toStreamType(type)
                    ),
                ]);

                return { type, categories, content };
            })
        );
    } catch (error) {
        if (!isCurrentCachedHydrationContext(runtime, playlistId, generation)) {
            return;
        }

        const errorBlockReason: XtreamContentInitBlockReason = 'error';
        patchState(runtime.store, (state) => {
            const nextLoadStates = {
                ...state.contentLoadStateByType,
            };

            for (const type of types) {
                nextLoadStates[type] = 'error';
            }

            return {
                isLoadingCategories: false,
                isLoadingContent: false,
                contentInitBlockReason: errorBlockReason,
                contentLoadStateByType: nextLoadStates,
            };
        });
        throw error;
    }

    if (!isCurrentCachedHydrationContext(runtime, playlistId, generation)) {
        return;
    }

    if (blockCacheForPendingRestore(runtime, playlistId, scope)) {
        return;
    }

    publishCachedEntries(runtime, playlistId, cachedEntries);
    await runDeferredReload(runtime);
}

export async function hydrateCachedContentForScope(
    runtime: XtreamContentRuntime,
    scope?: XtreamCachedContentScope | null
): Promise<void> {
    const ctx = getCredentialsFromStore(runtime);
    if (!ctx) return;

    if (blockCacheForPendingRestore(runtime, ctx.playlistId, scope)) {
        return;
    }

    if (isCachedContentScopeReady(runtime, scope)) {
        patchState(runtime.store, {
            isLoadingCategories: false,
            isLoadingContent: false,
            isContentInitialized: true,
            isPendingRestoreBlocked: false,
            contentInitBlockReason: null,
        });
        await runDeferredReload(runtime);
        return;
    }

    const requestKey = getCachedHydrationKey(ctx.playlistId, scope);
    const inFlightRequest =
        runtime.activeCachedHydrationPromises.get(requestKey);

    if (inFlightRequest) {
        return inFlightRequest;
    }

    const generation = runtime.cachedHydrationGeneration;
    const request = executeCachedContentHydration(
        runtime,
        ctx.playlistId,
        scope,
        generation
    ).finally(() => {
        if (runtime.activeCachedHydrationPromises.get(requestKey) === request) {
            runtime.activeCachedHydrationPromises.delete(requestKey);
        }
    });

    runtime.activeCachedHydrationPromises.set(requestKey, request);
    return request;
}
