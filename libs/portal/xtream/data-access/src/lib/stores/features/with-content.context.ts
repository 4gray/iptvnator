import { inject, Injector } from '@angular/core';
import {
    patchState,
    type StateSignals,
    type WritableStateSource,
} from '@ngrx/signals';
import {
    normalizeXtreamContentTypes,
    XtreamContentType,
} from '@iptvnator/shared/interfaces';
import { createLogger } from '@iptvnator/portal/shared/util/logger';
import {
    DataService,
    DatabaseService,
    RuntimeCapabilitiesService,
    SourceActivityService,
    XtreamPendingRestoreService,
} from '@iptvnator/services';
import {
    IXtreamDataSource,
    XTREAM_DATA_SOURCE,
} from '../../data-sources/xtream-data-source.interface';
import {
    XtreamApiService,
    XtreamCredentials,
} from '../../services/xtream-api.service';
import {
    ContentType,
    PortalStatusType,
    XtreamCachedContentScope,
    XtreamContentLoadState,
} from '../../xtream-state';
import { ContentState, createImportAbortError } from './with-content.state';

export type ContentStore = StateSignals<ContentState> &
    WritableStateSource<ContentState>;

/** What withContent reads from withPortal, which shares the store. */
export type ParentPortalStoreLike = {
    currentPlaylist?: () =>
        | (XtreamCredentials & {
              id?: string;
              xtreamContentTypes?: XtreamContentType[];
          })
        | null;
    playlistId?: () => string | null;
    portalStatus?: () => PortalStatusType;
    checkPortalStatus?: () => Promise<PortalStatusType>;
    selectedContentType?: () => ContentType | undefined;
};

export interface StoreCredentials {
    playlistId: string;
    credentials: XtreamCredentials;
}

/**
 * Services and the mutable bookkeeping that the withContent methods share.
 * One instance per store; the parts of the feature read and write it.
 */
export interface XtreamContentRuntime {
    readonly store: ContentStore;
    readonly logger: ReturnType<typeof createLogger>;
    readonly dataSource: IXtreamDataSource;
    readonly dataService: DataService;
    readonly databaseService: DatabaseService;
    readonly pendingRestoreService: XtreamPendingRestoreService;
    readonly sourceActivity: SourceActivityService;
    readonly xtreamApiService: XtreamApiService;
    readonly injector: Injector;
    readonly usesSqlite: boolean;
    readonly importTypes: ContentType[];
    /**
     * A filtered reload was requested (parental lock changed) while
     * the initial hydration was still publishing rows it read under
     * the previous lock state: those publications are withheld and
     * the reload runs once the hydration has settled.
     */
    reloadAfterInitialization: boolean;
    /** The publish guard of the LATEST deferred request (see below). */
    deferredPublishGuard: () => boolean;
    /** The section on screen when content initialization was asked for. */
    firstType: ContentType | undefined;
    /**
     * Set while an initialization runs ahead of the account check: saved
     * rows are read at once, anything remote waits for the answer.
     */
    beforeRemote: (() => Promise<void>) | undefined;
    activeInitializationPromise: Promise<void> | null;
    activeImportAbortController: AbortController | null;
    // Types that actually contacted the provider (or saved remote
    // data) in the current initialization. Cancellation cleanup must
    // only clear these: a type served entirely from the local cache
    // has nothing partial to clean up, and clearing it would throw
    // away a healthy catalog and force a full redownload.
    readonly sessionRemoteWorkTypes: Set<ContentType>;
    cachedHydrationGeneration: number;
    readonly activeCachedHydrationPromises: Map<string, Promise<void>>;
    /** Set by the feature once the reload methods exist. */
    reloadCatalog: (shouldPublish: () => boolean) => Promise<void>;
}

export function createXtreamContentRuntime(
    store: ContentStore,
    logger: ReturnType<typeof createLogger>
): XtreamContentRuntime {
    return {
        store,
        logger,
        dataSource: inject(XTREAM_DATA_SOURCE),
        dataService: inject(DataService),
        databaseService: inject(DatabaseService),
        pendingRestoreService: inject(XtreamPendingRestoreService),
        sourceActivity: inject(SourceActivityService),
        xtreamApiService: inject(XtreamApiService),
        injector: inject(Injector),
        usesSqlite: inject(RuntimeCapabilitiesService)
            .supportsXtreamSqliteDataSource,
        importTypes: ['live', 'vod', 'series'],
        reloadAfterInitialization: false,
        deferredPublishGuard: () => true,
        firstType: undefined,
        beforeRemote: undefined,
        activeInitializationPromise: null,
        activeImportAbortController: null,
        sessionRemoteWorkTypes: new Set<ContentType>(),
        cachedHydrationGeneration: 0,
        activeCachedHydrationPromises: new Map<string, Promise<void>>(),
        reloadCatalog: async () => undefined,
    };
}

export const getPortalStore = (
    runtime: XtreamContentRuntime
): ParentPortalStoreLike => runtime.store as ParentPortalStoreLike;

export const isEnabled = (
    runtime: XtreamContentRuntime,
    type: ContentType
): boolean =>
    !runtime.usesSqlite ||
    normalizeXtreamContentTypes(
        getPortalStore(runtime).currentPlaylist?.()?.xtreamContentTypes
    ).includes(type === 'vod' ? 'movie' : type);

/**
 * Helper to get credentials from parent store
 * This will be provided by the parent store's currentPlaylist
 */
export function getCredentialsFromStore(
    runtime: XtreamContentRuntime
): StoreCredentials | null {
    // Access parent store state (currentPlaylist is from withPortal)
    const storeAny = getPortalStore(runtime);
    const playlist = storeAny.currentPlaylist?.();
    const playlistId = storeAny.playlistId?.();

    if (!playlist || !playlistId) {
        return null;
    }

    return {
        playlistId,
        credentials: {
            allowedOutputFormats: playlist.allowedOutputFormats,
            serverUrl: playlist.serverUrl,
            username: playlist.username,
            password: playlist.password,
            userAgent: playlist.userAgent?.trim() || undefined,
        },
    };
}

export function getTypesForCacheScope(
    runtime: XtreamContentRuntime,
    scope?: XtreamCachedContentScope | null
): ContentType[] {
    switch (scope) {
        case 'live':
        case 'vod':
        case 'series':
            return isEnabled(runtime, scope) ? [scope] : [];
        case 'search':
        case 'recently-added':
        default:
            return runtime.importTypes.filter((type) =>
                isEnabled(runtime, type)
            );
    }
}

export function hasPendingRestoreOrReadFailure(
    runtime: XtreamContentRuntime,
    playlistId: string
): boolean {
    try {
        return runtime.pendingRestoreService.getOrThrow(playlistId) !== null;
    } catch {
        return true;
    }
}

export function throwIfImportCancelled(
    runtime: XtreamContentRuntime,
    expectedImportSessionId?: string | null
): void {
    const { store } = runtime;
    if (
        store.contentInitBlockReason() === 'cancelled' ||
        (expectedImportSessionId != null &&
            store.activeImportSessionId() !== expectedImportSessionId)
    ) {
        throw createImportAbortError();
    }
}

export function markContentScopeLoading(
    runtime: XtreamContentRuntime,
    scope?: XtreamCachedContentScope | null,
    options?: { preserveInitialized?: boolean }
): void {
    const types = getTypesForCacheScope(runtime, scope);

    patchState(runtime.store, (state) => {
        const nextLoadStates = {
            ...state.contentLoadStateByType,
        };

        for (const type of types) {
            nextLoadStates[type] = 'loading';
        }

        return {
            isLoadingCategories: types.length > 0,
            isLoadingContent: types.length > 0,
            isImporting: false,
            isContentInitialized: options?.preserveInitialized
                ? state.isContentInitialized
                : false,
            contentInitBlockReason: null,
            catalogHead: null,
            contentLoadStateByType: nextLoadStates,
        };
    });
}

export function updateContentTypeLoadState(
    runtime: XtreamContentRuntime,
    type: ContentType,
    loadState: XtreamContentLoadState
): void {
    patchState(runtime.store, (state) => ({
        contentLoadStateByType: {
            ...state.contentLoadStateByType,
            [type]: loadState,
        },
    }));
}

/**
 * Runs a deferred filtered reload once the initial hydration settled.
 * The requester's guard travels with it: a relock during these reads
 * supersedes them exactly as it would an ordinary reload.
 */
export async function runDeferredReload(
    runtime: XtreamContentRuntime
): Promise<void> {
    if (!runtime.reloadAfterInitialization) {
        return;
    }
    runtime.reloadAfterInitialization = false;
    const shouldPublish = runtime.deferredPublishGuard;
    runtime.deferredPublishGuard = () => true;
    await runtime.reloadCatalog(shouldPublish);
}
