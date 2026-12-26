import type {
    DatabaseService,
    ParentalLockService,
    XtreamPendingRestoreService,
} from '@iptvnator/services';
import type {
    XtreamContentType,
    XtreamLiveStream,
    XtreamVodStream,
    XtreamSerieItem,
} from '@iptvnator/shared/interfaces';
import type { Injector } from '@angular/core';
import { loadCategorySelectionRuntime } from '@iptvnator/services';
import type { XtreamImportStatus } from '@iptvnator/services';
import { capturePersonalScopeGuard } from '@iptvnator/services/profiles/active-scope';
import { awaitRemoteGate } from './xtream-data-source.interface';
import type {
    CategoryType,
    StreamType,
    XtreamApiService,
    XtreamCredentials,
} from '../services/xtream-api.service';
import type {
    DbCategoryType,
    XtreamCategoryFromDb,
    XtreamContentItem,
    XtreamOperationOptions,
} from './xtream-data-source.interface';

/** Failed imports may retain committed chunks when their first cleanup fails. */
export async function clearIncompleteCatalog(
    db: Pick<DatabaseService, 'clearXtreamImportCache'>,
    playlistId: string,
    type: XtreamContentType
): Promise<void> {
    if (!(await db.clearXtreamImportCache(playlistId, type)))
        throw new Error('Could not clear incomplete catalog cache.');
}

/** Cold category import stays outside the warm-cache/startup dependency path. */
export async function loadRemoteCategories(
    services: {
        db: DatabaseService;
        api: XtreamApiService;
        pending: XtreamPendingRestoreService;
        locks: ParentalLockService;
    },
    playlistId: string,
    credentials: XtreamCredentials,
    type: CategoryType,
    dbType: DbCategoryType,
    options?: XtreamOperationOptions
): Promise<XtreamCategoryFromDb[]> {
    options?.signal?.throwIfAborted();
    options?.onPhaseChange?.('loading-categories');
    options?.signal?.throwIfAborted();
    const remoteData = await services.api.getCategories(credentials, type, {
        sessionId: options?.sessionId,
    });
    options?.signal?.throwIfAborted();
    if (remoteData && Array.isArray(remoteData) && remoteData.length > 0) {
        const hidden = services.pending.get(playlistId)?.hiddenCategories;
        const hiddenIds = hidden?.length
            ? hidden
                  .filter((category) => category.categoryType === dbType)
                  .map((category) => category.xtreamId)
            : undefined;
        options?.onPhaseChange?.('saving-categories');
        options?.signal?.throwIfAborted();
        await services.db.saveXtreamCategories(
            playlistId,
            remoteData,
            dbType,
            hiddenIds,
            services.locks.lockedXtreamIds(playlistId, dbType)
        );
    }
    return services.db.getXtreamCategories(playlistId, dbType);
}

interface CatalogLoadContext {
    dbService: DatabaseService;
    apiService: XtreamApiService;
    pendingRestoreService: XtreamPendingRestoreService;
    parentalLock: ParentalLockService;
    injector: Injector;
    recoverRawCategoryIds: (
        playlistId: string,
        type: DbCategoryType,
        rows: XtreamCategoryFromDb[],
        credentials?: XtreamCredentials
    ) => Promise<XtreamCategoryFromDb[]>;
}

export async function loadCategories(
    this: CatalogLoadContext,
    playlistId: string,
    credentials: XtreamCredentials,
    type: CategoryType,
    dbType: DbCategoryType,
    options?: XtreamOperationOptions
): Promise<XtreamCategoryFromDb[]> {
    const importType = type === 'vod' ? 'movie' : type;
    const importStatus = await this.dbService.getXtreamImportStatus(
        playlistId,
        importType
    );
    options?.signal?.throwIfAborted();
    await recoverIncompleteCategoryImport.call(
        this,
        playlistId,
        importType,
        importStatus,
        options
    );
    // Fetch from DB directly — avoids a separate 'has' round-trip.
    // An empty result means the cache is cold; proceed to fetch from API.
    options?.signal?.throwIfAborted();
    const requireScope = capturePersonalScopeGuard();
    const runtime = await loadCategorySelectionRuntime();
    requireScope();
    if (
        runtime?.categorySelectionClientFor(this.injector)?.supports(playlistId)
    )
        await this.recoverRawCategoryIds(
            playlistId,
            dbType,
            await this.dbService.getAllXtreamCategories(playlistId, dbType),
            credentials
        );
    options?.signal?.throwIfAborted();
    const cached = await this.dbService.getXtreamCategories(playlistId, dbType);
    options?.signal?.throwIfAborted();
    // The read is filtered by the parental lock, so an empty result is
    // not proof of a cold cache: a type whose every category is locked
    // is complete and must not be refetched from the provider.
    if (
        importStatus === 'completed' &&
        (cached.length > 0 ||
            (await this.dbService.hasXtreamCategories(playlistId, dbType)))
    ) {
        return cached;
    }

    await awaitRemoteGate(options);
    options?.signal?.throwIfAborted();
    return loadRemoteCategories(
        {
            db: this.dbService,
            api: this.apiService,
            pending: this.pendingRestoreService,
            locks: this.parentalLock,
        },
        playlistId,
        credentials,
        type,
        dbType,
        options
    );
}

async function recoverIncompleteCategoryImport(
    this: CatalogLoadContext,
    playlistId: string,
    importType: XtreamContentType,
    importStatus: XtreamImportStatus,
    options?: XtreamOperationOptions
): Promise<void> {
    // Bootstrap owns recovery; a reader may be observing an active import.
    if (
        options?.sessionId &&
        importStatus !== 'completed' &&
        (importStatus !== 'idle' ||
            this.pendingRestoreService.get(playlistId)
                ?.preservePlaybackPositions)
    ) {
        await awaitRemoteGate(options);
        options?.signal?.throwIfAborted();
        await clearIncompleteCatalog(this.dbService, playlistId, importType);
    }
}

export async function loadContent(
    this: CatalogLoadContext,
    playlistId: string,
    credentials: XtreamCredentials,
    type: StreamType,
    onProgress?: (count: number) => void,
    onTotal?: (total: number) => void,
    options?: XtreamOperationOptions
): Promise<XtreamContentItem[]> {
    const importStatus = await this.dbService.getXtreamImportStatus(
        playlistId,
        type
    );
    options?.signal?.throwIfAborted();
    // Fetch from DB directly — avoids a separate 'has' round-trip.
    // An empty result means the cache is cold; proceed to fetch from API.
    const cached = await this.dbService.getXtreamContent(playlistId, type);
    options?.signal?.throwIfAborted();
    // Filtered by the parental lock like the category read: empty is not
    // cold while unfiltered rows exist.
    if (
        importStatus === 'completed' &&
        (cached.length > 0 ||
            (await this.dbService.hasXtreamContent(playlistId, type)))
    ) {
        return cached;
    }

    // Fetch from API
    await awaitRemoteGate(options);
    options?.onPhaseChange?.(
        type === 'live'
            ? 'loading-live'
            : type === 'movie'
              ? 'loading-movies'
              : 'loading-series'
    );
    options?.signal?.throwIfAborted();
    const remoteData = await this.apiService.getStreams(credentials, type, {
        sessionId: options?.sessionId,
    });
    options?.signal?.throwIfAborted();

    await saveRemoteContent.call(
        this,
        playlistId,
        type,
        importStatus,
        remoteData,
        onProgress,
        onTotal,
        options
    );

    // Return from cache (now populated)
    return this.dbService.getXtreamContent(playlistId, type);
}

async function saveRemoteContent(
    this: CatalogLoadContext,
    playlistId: string,
    type: StreamType,
    importStatus: XtreamImportStatus,
    remoteData: Awaited<ReturnType<XtreamApiService['getStreams']>>,
    onProgress?: (count: number) => void,
    onTotal?: (total: number) => void,
    options?: XtreamOperationOptions
): Promise<void> {
    if (remoteData && Array.isArray(remoteData) && remoteData.length > 0) {
        // Report total items to import
        if (onTotal) {
            onTotal(remoteData.length);
        }

        // Save to cache with progress tracking
        options?.signal?.throwIfAborted();
        await this.dbService.saveXtreamContent(
            playlistId,
            remoteData as
                XtreamLiveStream[] | XtreamVodStream[] | XtreamSerieItem[],
            type,
            onProgress,
            options
        );
        options?.signal?.throwIfAborted();
        // A refill of a completed empty type has no bootstrap owner to finish it.
        if (
            !options?.sessionId &&
            importStatus === 'completed' &&
            !(await this.dbService.setXtreamImportStatus(
                playlistId,
                type,
                'completed'
            ))
        ) {
            throw new Error('Could not persist catalog completion status.');
        }
    }
}
