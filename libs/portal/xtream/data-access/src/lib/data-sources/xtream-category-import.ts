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
        requireOwner: () => void;
    },
    playlistId: string,
    credentials: XtreamCredentials,
    type: CategoryType,
    dbType: DbCategoryType,
    options?: XtreamOperationOptions
): Promise<XtreamCategoryFromDb[]> {
    services.requireOwner();
    options?.onPhaseChange?.('loading-categories');
    services.requireOwner();
    const remoteData = await services.api.getCategories(credentials, type, {
        sessionId: options?.sessionId,
    });
    services.requireOwner();
    if (remoteData && Array.isArray(remoteData) && remoteData.length > 0) {
        const hidden = services.pending.get(playlistId)?.hiddenCategories;
        const hiddenIds = hidden?.length
            ? hidden
                  .filter((category) => category.categoryType === dbType)
                  .map((category) => category.xtreamId)
            : undefined;
        options?.onPhaseChange?.('saving-categories');
        services.requireOwner();
        await services.db.saveXtreamCategories(
            playlistId,
            remoteData,
            dbType,
            hiddenIds,
            services.locks.lockedXtreamIds(playlistId, dbType)
        );
    }
    services.requireOwner();
    const cached = await services.db.getXtreamCategories(playlistId, dbType);
    services.requireOwner();
    return cached;
}

interface CatalogLoadContext {
    dbService: DatabaseService;
    apiService: XtreamApiService;
    pendingRestoreService: XtreamPendingRestoreService;
    parentalLock: ParentalLockService;
    injector: Injector;
    requireOwner: () => void;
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
    this.requireOwner();
    const importType = type === 'vod' ? 'movie' : type;
    const importStatus = await this.dbService.getXtreamImportStatus(
        playlistId,
        importType
    );
    this.requireOwner();
    await recoverIncompleteCategoryImport.call(
        this,
        playlistId,
        importType,
        importStatus,
        options
    );
    // Fetch from DB directly — avoids a separate 'has' round-trip.
    // An empty result means the cache is cold; proceed to fetch from API.
    this.requireOwner();
    const runtime = await loadCategorySelectionRuntime();
    this.requireOwner();
    if (
        runtime
            ?.categorySelectionClientFor(this.injector)
            ?.mayRequireSelection(playlistId)
    ) {
        const rows = await this.dbService.getAllXtreamCategories(
            playlistId,
            dbType
        );
        this.requireOwner();
        await this.recoverRawCategoryIds(playlistId, dbType, rows, credentials);
        this.requireOwner();
    }
    this.requireOwner();
    const cached = await this.dbService.getXtreamCategories(playlistId, dbType);
    this.requireOwner();
    // The read is filtered by the parental lock, so an empty result is
    // not proof of a cold cache: a type whose every category is locked
    // is complete and must not be refetched from the provider.
    if (importStatus === 'completed') {
        const exists =
            cached.length > 0 ||
            (await this.dbService.hasXtreamCategories(playlistId, dbType));
        this.requireOwner();
        if (exists) return cached;
    }

    await awaitRemoteGate(options);
    this.requireOwner();
    return loadRemoteCategories(
        {
            db: this.dbService,
            api: this.apiService,
            pending: this.pendingRestoreService,
            locks: this.parentalLock,
            requireOwner: this.requireOwner,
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
        this.requireOwner();
        await clearIncompleteCatalog(this.dbService, playlistId, importType);
        this.requireOwner();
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
    this.requireOwner();
    const importStatus = await this.dbService.getXtreamImportStatus(
        playlistId,
        type
    );
    this.requireOwner();
    // Fetch from DB directly — avoids a separate 'has' round-trip.
    // An empty result means the cache is cold; proceed to fetch from API.
    const cached = await this.dbService.getXtreamContent(playlistId, type);
    this.requireOwner();
    // Filtered by the parental lock like the category read: empty is not
    // cold while unfiltered rows exist.
    if (importStatus === 'completed') {
        const exists =
            cached.length > 0 ||
            (await this.dbService.hasXtreamContent(playlistId, type));
        this.requireOwner();
        if (exists) return cached;
    }

    // Fetch from API
    await awaitRemoteGate(options);
    this.requireOwner();
    options?.onPhaseChange?.(
        type === 'live'
            ? 'loading-live'
            : type === 'movie'
              ? 'loading-movies'
              : 'loading-series'
    );
    this.requireOwner();
    const remoteData = await this.apiService.getStreams(credentials, type, {
        sessionId: options?.sessionId,
    });
    this.requireOwner();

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
    this.requireOwner();
    const result = await this.dbService.getXtreamContent(playlistId, type);
    this.requireOwner();
    return result;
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
        this.requireOwner();
        if (onTotal) {
            onTotal(remoteData.length);
        }

        // Save to cache with progress tracking
        this.requireOwner();
        await this.dbService.saveXtreamContent(
            playlistId,
            remoteData as
                XtreamLiveStream[] | XtreamVodStream[] | XtreamSerieItem[],
            type,
            onProgress
                ? (count) => {
                      // IPC events run outside the save promise. Its own guard
                      // below still rejects the request after a lost owner.
                      try {
                          this.requireOwner();
                      } catch {
                          return;
                      }
                      onProgress(count);
                  }
                : undefined,
            options
        );
        this.requireOwner();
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
        this.requireOwner();
    }
}
