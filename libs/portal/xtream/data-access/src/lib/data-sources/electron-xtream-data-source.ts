import { personalScopeGeneration } from '@iptvnator/services/profiles/active-scope';
import { inject, Injectable, Injector } from '@angular/core';
import { sourceVerificationEpoch } from '@iptvnator/services/source-sync/connection';
import { captureCategoryOwnerGuard } from './category-owner-guard';
import { Store } from '@ngrx/store';
import { selectAllPlaylistsMeta } from '@iptvnator/m3u-state';
import {
    DatabaseService,
    loadCategorySelectionRuntime,
    ParentalLockService,
    PlaybackPositionService,
    XtreamPendingRestoreService,
    XtreamImportStatus,
    VodSourcePinService,
} from '@iptvnator/services';
import {
    normalizeXtreamContentTypes,
    XtreamContentType,
    ContentMetadataPatch,
    type ElectronBridgeXtreamDeferredLiveHistory,
    PlaybackPositionData,
    PlaylistMeta,
    XtreamPendingRestoreState,
} from '@iptvnator/shared/interfaces';
import {
    CategoryType,
    StreamType,
    XtreamApiService,
    XtreamCredentials,
} from '../services/xtream-api.service';
import {
    DbCategoryType,
    IXtreamDataSource,
    XtreamPlayedContent,
    XtreamCollectionRef,
    xtreamCollectionId,
    mapCategoryTypeToDbType,
    XtreamOperationOptions,
    awaitRemoteGate,
    XtreamCategoryFromDb,
    XtreamContentItem,
    XtreamPlaylistData,
} from './xtream-data-source.interface';

/**
 * Electron implementation of the Xtream data source.
 * Uses DB-first strategy: check DB, fetch API if needed, cache to DB.
 */
@Injectable({ providedIn: 'root' })
export class ElectronXtreamDataSource implements IXtreamDataSource {
    private readonly playlistMetas = inject(Store, {
        optional: true,
    })?.selectSignal(selectAllPlaylistsMeta);
    private readonly dbService = inject(DatabaseService);
    private readonly playbackService = inject(PlaybackPositionService);
    private readonly vodSourcePinService = inject(VodSourcePinService);
    private readonly pendingRestoreService = inject(
        XtreamPendingRestoreService
    );
    private readonly injector = inject(Injector);
    private readonly apiService = inject(XtreamApiService);
    private readonly parentalLock = inject(ParentalLockService);
    private readonly categoryRequests = new Map<
        string,
        Promise<XtreamCategoryFromDb[]>
    >();
    private readonly contentRequests = new Map<
        string,
        Promise<XtreamContentItem[]>
    >();

    private async getEnabledContentTypes(
        playlistId: string
    ): Promise<XtreamContentType[]> {
        // The app already owns reactive source metadata. Do not re-read the
        // entire playlist over IPC for every category/content/cache check.
        const meta = this.playlistMetas?.().find(
            (row) => row._id === playlistId
        );
        const playlist = meta ?? (await this.getPlaylist(playlistId));
        return normalizeXtreamContentTypes(playlist?.xtreamContentTypes);
    }

    private async isEnabled(
        playlistId: string,
        type: string
    ): Promise<boolean> {
        const normalized = type === 'vod' || type === 'movies' ? 'movie' : type;
        return (await this.getEnabledContentTypes(playlistId)).some(
            (value) => value === normalized
        );
    }

    private async getImportStatus(
        playlistId: string,
        type: 'live' | 'movie' | 'series'
    ): Promise<XtreamImportStatus> {
        return this.dbService.getXtreamImportStatus(playlistId, type);
    }

    // =========================================================================
    // Playlist Operations
    // =========================================================================

    async getPlaylist(playlistId: string): Promise<XtreamPlaylistData | null> {
        const playlist = await this.dbService.getPlaylistById(playlistId);
        return playlist as XtreamPlaylistData | null;
    }

    async createPlaylist(playlist: XtreamPlaylistData): Promise<void> {
        await this.dbService.createPlaylist({
            _id: playlist.id,
            title: playlist.name,
            serverUrl: playlist.serverUrl,
            username: playlist.username,
            password: playlist.password,
        } as unknown as PlaylistMeta);
    }

    async updatePlaylist(
        playlistId: string,
        updates: Partial<XtreamPlaylistData>
    ): Promise<void> {
        await this.dbService.updateXtreamPlaylistDetails({
            id: playlistId,
            title: updates.name,
            username: updates.username,
            password: updates.password,
            serverUrl: updates.serverUrl,
        });
    }

    async rememberServerTimezone(
        playlistId: string,
        credentials: XtreamCredentials,
        serverTimezone: string
    ): Promise<void> {
        // One conditional UPDATE in the worker (`DB_SET_PLAYLIST_SERVER_TIMEZONE`):
        // the row-level connection match and the no-op-when-equal check
        // happen inside the statement, never as a read here.
        await this.dbService.setXtreamPlaylistServerTimezone(
            playlistId,
            {
                serverUrl: credentials.serverUrl,
                username: credentials.username,
                password: credentials.password,
            },
            serverTimezone
        );
    }

    async deletePlaylist(playlistId: string): Promise<void> {
        await this.dbService.deletePlaylist(playlistId);
    }

    // =========================================================================
    // Category Operations
    // =========================================================================

    async hasCategories(
        playlistId: string,
        type: DbCategoryType
    ): Promise<boolean> {
        if (!(await this.isEnabled(playlistId, type))) return true;
        return this.dbService.hasXtreamCategories(playlistId, type);
    }

    async getCategories(
        playlistId: string,
        credentials: XtreamCredentials,
        type: CategoryType,
        options?: XtreamOperationOptions
    ): Promise<XtreamCategoryFromDb[]> {
        // Fail closed with the renderer: while the lock store is loading,
        // unreadable or its SQLite index not yet reconciled, the index may
        // still carry a stale `locked = false` stamp, so nothing is served.
        if (this.parentalLock.withholdsEverything?.()) {
            return [];
        }
        const { requireOwner, visibleRows } = this.captureCatalogOwner(options);
        const enabled = await this.isEnabled(playlistId, type);
        requireOwner();
        if (!enabled) return [];
        const dbType = mapCategoryTypeToDbType(type);
        // Import cancellation must not reject independent detail/cache readers.
        if (options?.signal || options?.sessionId) {
            const rows = await this.loadCategories(
                playlistId,
                credentials,
                type,
                dbType,
                options,
                requireOwner
            );
            return visibleRows(rows);
        }
        // The lock version keys the share: a read issued under an older lock
        // state (still unlocked, or locks since edited) answers with rows the
        // caller under the newer state must not be handed.
        const requestKey = `${playlistId}:${dbType}:${this.parentalLock.version()}:${personalScopeGeneration()}:${sourceVerificationEpoch()}`;
        const inFlightRequest = this.categoryRequests.get(requestKey);

        if (inFlightRequest) {
            return inFlightRequest;
        }

        const request = this.loadCategories(
            playlistId,
            credentials,
            type,
            dbType,
            options,
            requireOwner
        ).finally(() => {
            this.categoryRequests.delete(requestKey);
        });

        this.categoryRequests.set(requestKey, request);
        return request;
    }

    private captureCatalogOwner(options?: XtreamOperationOptions) {
        const requireScope = captureCategoryOwnerGuard(options?.signal);
        const lockVersion = this.parentalLock.version();
        const mayPublish = () =>
            lockVersion === this.parentalLock.version() &&
            !this.parentalLock.withholdsEverything?.();
        const requireOwner = () => {
            requireScope();
            // Only bootstrap owns a deferred filtered reload after a relock.
            if (!options?.sessionId && !mayPublish())
                throw new Error('Catalog owner changed');
        };
        const visibleRows = <T>(rows: T[]) => {
            requireOwner();
            return mayPublish() ? rows : [];
        };
        return { requireOwner, visibleRows };
    }

    private catalogLoadContext(
        requireOwner: () => void,
        options: XtreamOperationOptions | undefined
    ) {
        return {
            dbService: this.dbService,
            apiService: this.apiService,
            pendingRestoreService: this.pendingRestoreService,
            parentalLock: this.parentalLock,
            injector: this.injector,
            requireOwner,
            recoverRawCategoryIds: (
                playlistId: string,
                type: DbCategoryType,
                rows: XtreamCategoryFromDb[],
                credentials?: XtreamCredentials
            ) =>
                this.recoverRawCategoryIds(
                    playlistId,
                    type,
                    rows,
                    requireOwner,
                    credentials,
                    false,
                    options
                ),
        };
    }

    private async loadCatalogRuntime(
        options: XtreamOperationOptions | undefined,
        requireOwner: () => void
    ) {
        requireOwner();
        options?.onPhaseChange?.('loading-cached');
        requireOwner();
        const runtime = await import('./xtream-category-import');
        requireOwner();
        return runtime;
    }

    private async loadCategories(
        playlistId: string,
        credentials: XtreamCredentials,
        type: CategoryType,
        dbType: DbCategoryType,
        options: XtreamOperationOptions | undefined,
        requireOwner: () => void
    ): Promise<XtreamCategoryFromDb[]> {
        const runtime = await this.loadCatalogRuntime(options, requireOwner);
        return runtime.loadCategories.call(
            this.catalogLoadContext(requireOwner, options),
            playlistId,
            credentials,
            type,
            dbType,
            options
        );
    }

    private async recoverRawCategoryIds(
        playlistId: string,
        type: DbCategoryType,
        rows: XtreamCategoryFromDb[],
        requireScope: () => void,
        credentials?: XtreamCredentials,
        refreshRawIdentity = false,
        options?: XtreamOperationOptions
    ): Promise<XtreamCategoryFromDb[]> {
        requireScope();
        if (
            !refreshRawIdentity &&
            !rows.some((row) => row.rawCategoryId == null)
        )
            return rows;
        const runtime = await loadCategorySelectionRuntime();
        requireScope();
        if (!runtime) {
            if (refreshRawIdentity)
                throw new Error('Linked category source unavailable');
            return rows;
        }
        await awaitRemoteGate(options);
        requireScope();
        const { recoverRawCategoryIds } =
            await import('./electron-xtream-category-recovery');
        requireScope();
        return recoverRawCategoryIds(
            {
                injector: this.injector,
                db: this.dbService,
                api: this.apiService,
                sessionId: options?.sessionId,
                getPlaylist: (id) => this.getPlaylist(id),
            },
            runtime,
            playlistId,
            type,
            rows,
            credentials,
            refreshRawIdentity,
            requireScope
        );
    }
    async getAllCategories(
        playlistId: string,
        type: DbCategoryType,
        refreshRawIdentity = false
    ): Promise<XtreamCategoryFromDb[]> {
        const requireScope = captureCategoryOwnerGuard();
        return this.recoverRawCategoryIds(
            playlistId,
            type,
            await this.dbService.getAllXtreamCategories(playlistId, type),
            requireScope,
            undefined,
            refreshRawIdentity
        );
    }

    async getCachedCategories(
        playlistId: string,
        type: CategoryType
    ): Promise<XtreamCategoryFromDb[]> {
        // Same fail-closed gate as the live reads: the warm-route hydration
        // reads the cache directly and must not publish rows a stale index
        // stamp still marks unlocked.
        if (this.parentalLock.withholdsEverything?.()) {
            return [];
        }
        if (!(await this.isEnabled(playlistId, type))) return [];
        return this.dbService.getXtreamCategories(
            playlistId,
            mapCategoryTypeToDbType(type)
        );
    }

    // =========================================================================
    // Content/Stream Operations
    // =========================================================================

    async hasContent(
        playlistId: string,
        type: 'live' | 'movie' | 'series'
    ): Promise<boolean> {
        if (!(await this.isEnabled(playlistId, type))) return true;
        const status = await this.getImportStatus(playlistId, type);
        if (status !== 'completed' && status !== 'idle') return false;
        return this.dbService.hasXtreamContent(playlistId, type);
    }

    async getContent(
        playlistId: string,
        credentials: XtreamCredentials,
        type: StreamType,
        onProgress?: (count: number) => void,
        onTotal?: (total: number) => void,
        options?: XtreamOperationOptions
    ): Promise<XtreamContentItem[]> {
        // Fail closed with the renderer: while the lock store is loading,
        // unreadable or its SQLite index not yet reconciled, the index may
        // still carry a stale `locked = false` stamp, so nothing is served.
        if (this.parentalLock.withholdsEverything?.()) {
            return [];
        }
        const { requireOwner, visibleRows } = this.captureCatalogOwner(options);
        const enabled = await this.isEnabled(playlistId, type);
        requireOwner();
        if (!enabled) return [];
        if (options?.signal || options?.sessionId) {
            const rows = await this.loadContent(
                playlistId,
                credentials,
                type,
                onProgress,
                onTotal,
                options,
                requireOwner
            );
            return visibleRows(rows);
        }
        const requestKey = `${playlistId}:${type}:${this.parentalLock.version()}:${personalScopeGeneration()}:${sourceVerificationEpoch()}`;
        const inFlightRequest = this.contentRequests.get(requestKey);

        if (inFlightRequest) {
            return inFlightRequest;
        }

        const request = this.loadContent(
            playlistId,
            credentials,
            type,
            onProgress,
            onTotal,
            options,
            requireOwner
        ).finally(() => {
            this.contentRequests.delete(requestKey);
        });

        this.contentRequests.set(requestKey, request);
        return request;
    }

    private async loadContent(
        playlistId: string,
        credentials: XtreamCredentials,
        type: StreamType,
        onProgress: ((count: number) => void) | undefined,
        onTotal: ((total: number) => void) | undefined,
        options: XtreamOperationOptions | undefined,
        requireOwner: () => void
    ): Promise<XtreamContentItem[]> {
        const runtime = await this.loadCatalogRuntime(options, requireOwner);
        return runtime.loadContent.call(
            this.catalogLoadContext(requireOwner, options),
            playlistId,
            credentials,
            type,
            onProgress,
            onTotal,
            options
        );
    }

    async getContentHead(
        playlistId: string,
        type: Exclude<StreamType, 'live'>,
        limit: number
    ): Promise<XtreamContentItem[]> {
        // The same fail-closed gates as the list it is the first page of.
        if (this.parentalLock.withholdsEverything?.()) {
            return [];
        }
        if (!(await this.isEnabled(playlistId, type))) return [];
        return this.dbService.getXtreamContentHead(playlistId, type, limit);
    }

    async getCachedContent(
        playlistId: string,
        type: StreamType
    ): Promise<XtreamContentItem[]> {
        // Same fail-closed gate as the live reads: the warm-route hydration
        // reads the cache directly and must not publish rows a stale index
        // stamp still marks unlocked.
        if (this.parentalLock.withholdsEverything?.()) {
            return [];
        }
        if (!(await this.isEnabled(playlistId, type))) return [];
        return this.dbService.getXtreamContent(playlistId, type);
    }

    // =========================================================================
    // Search Operations
    // =========================================================================

    async searchContent(
        playlistId: string,
        searchTerm: string,
        types: string[],
        excludeHidden?: boolean
    ): Promise<XtreamContentItem[]> {
        // Fail closed with the renderer: while the lock store is loading,
        // unreadable or its SQLite index not yet reconciled, the index may
        // still carry a stale `locked = false` stamp, so nothing is served.
        if (this.parentalLock.withholdsEverything?.()) {
            return [];
        }
        const enabled = await this.getEnabledContentTypes(playlistId);
        const selected = types.filter((type) =>
            enabled.some((value) => value === type)
        );
        if (!selected.length) return [];
        return this.dbService.searchXtreamContent(
            playlistId,
            searchTerm,
            selected,
            excludeHidden
        );
    }

    // =========================================================================
    // Favorites Operations
    // =========================================================================

    async getFavorites(
        playlistId: string,
        _hydrate?: boolean,
        strict = false
    ): Promise<import('./xtream-data-source.interface').XtreamFavoriteItem[]> {
        return strict
            ? this.dbService.getFavoritesOrThrow(playlistId)
            : this.dbService.getFavorites(playlistId);
    }

    async addFavorite(
        contentId: XtreamCollectionRef,
        playlistId: string,
        backdropUrl?: string
    ): Promise<void> {
        await this.dbService.addToFavoritesOrThrow(
            xtreamCollectionId(contentId),
            playlistId,
            backdropUrl
        );
    }

    async removeFavorite(
        contentId: XtreamCollectionRef,
        playlistId: string
    ): Promise<void> {
        const removed = await this.dbService.removeFromFavorites(
            xtreamCollectionId(contentId),
            playlistId
        );
        if (!removed) throw new Error('Favorite could not be removed');
    }

    async isFavorite(
        contentId: XtreamCollectionRef,
        playlistId: string
    ): Promise<boolean> {
        return this.dbService.isFavorite(
            xtreamCollectionId(contentId),
            playlistId
        );
    }

    // =========================================================================
    // Recently Viewed Operations
    // =========================================================================

    async getRecentItems(
        playlistId: string,
        options?: { all: true }
    ): Promise<XtreamContentItem[]> {
        return options?.all
            ? this.dbService.getRecentItemsOrThrow(playlistId)
            : this.dbService.getRecentItems(playlistId);
    }

    async addRecentItem(
        contentId: XtreamCollectionRef,
        playlistId: string,
        backdropUrl?: string,
        _playedContent?: XtreamPlayedContent,
        viewedAt?: string
    ): Promise<void> {
        await this.dbService.addRecentItem(
            xtreamCollectionId(contentId),
            playlistId,
            backdropUrl,
            ...(viewedAt === undefined ? [] : [viewedAt])
        );
    }

    deferLiveHistory(
        playlistId: string,
        item: ElectronBridgeXtreamDeferredLiveHistory
    ): Promise<boolean> {
        return this.dbService.deferLiveHistory(playlistId, item);
    }

    async removeRecentItem(
        contentId: XtreamCollectionRef,
        playlistId: string
    ): Promise<void> {
        await this.dbService.removeRecentItem(
            xtreamCollectionId(contentId),
            playlistId
        );
    }

    async clearRecentItems(playlistId: string): Promise<void> {
        await this.dbService.clearPlaylistRecentItems(playlistId);
    }

    // =========================================================================
    // Content Lookup
    // =========================================================================

    async getContentByXtreamId(
        xtreamId: number,
        playlistId: string,
        contentType?: 'live' | 'movie' | 'series',
        identity?: ContentMetadataPatch,
        categoryId?: number,
        excludeLocked?: boolean,
        fallbackToUniqueCategory?: boolean
    ): Promise<XtreamContentItem | null> {
        if (
            categoryId !== undefined ||
            excludeLocked ||
            fallbackToUniqueCategory
        ) {
            return this.dbService.getContentByXtreamId(
                xtreamId,
                playlistId,
                contentType,
                identity,
                categoryId,
                ...(fallbackToUniqueCategory
                    ? ([excludeLocked, true] as const)
                    : excludeLocked
                      ? [true]
                      : [])
            );
        }
        return this.dbService.getContentByXtreamId(
            xtreamId,
            playlistId,
            contentType,
            ...(identity ? [identity] : [])
        );
    }

    async setContentMetadataIfMissing(
        contentId: XtreamCollectionRef,
        playlistId: string,
        patch: ContentMetadataPatch
    ): Promise<void> {
        void playlistId;
        await this.dbService.setContentMetadataIfMissing(
            xtreamCollectionId(contentId),
            patch
        );
    }

    // =========================================================================
    // Playback Position Operations
    // =========================================================================

    async savePlaybackPosition(
        playlistId: string,
        data: PlaybackPositionData
    ): Promise<void> {
        await this.playbackService.savePlaybackPosition(playlistId, data);
    }

    async getPlaybackPosition(
        playlistId: string,
        contentXtreamId: number,
        contentType: 'vod' | 'episode'
    ): Promise<PlaybackPositionData | null> {
        return this.playbackService.getPlaybackPosition(
            playlistId,
            contentXtreamId,
            contentType
        );
    }

    async getSeriesPlaybackPositions(
        playlistId: string,
        seriesXtreamId: number
    ): Promise<PlaybackPositionData[]> {
        return this.playbackService.getSeriesPlaybackPositions(
            playlistId,
            seriesXtreamId
        );
    }

    async getRecentPlaybackPositions(
        playlistId: string,
        limit?: number
    ): Promise<PlaybackPositionData[]> {
        return this.playbackService.getRecentPlaybackPositions(
            playlistId,
            limit
        );
    }

    async getAllPlaybackPositions(
        playlistId: string
    ): Promise<PlaybackPositionData[]> {
        // Failure-propagating on purpose: the store and catalog caches must
        // not mistake a failed read for an authoritative empty list.
        return this.playbackService.getAllPlaybackPositionsOrThrow(playlistId);
    }

    async clearPlaybackPosition(
        playlistId: string,
        contentXtreamId: number,
        contentType: 'vod' | 'episode'
    ): Promise<void> {
        await this.playbackService.clearPlaybackPosition(
            playlistId,
            contentXtreamId,
            contentType
        );
    }

    async savePlaybackPositionsBatch(
        playlistId: string,
        items: PlaybackPositionData[]
    ): Promise<void> {
        await this.playbackService.savePlaybackPositionsBatch(
            playlistId,
            items
        );
    }

    async clearPlaybackPositionsBatch(
        playlistId: string,
        items: { contentXtreamId: number; contentType: 'vod' | 'episode' }[]
    ): Promise<void> {
        await this.playbackService.clearPlaybackPositionsBatch(
            playlistId,
            items
        );
    }

    // =========================================================================
    // Cleanup Operations
    // =========================================================================

    /**
     * No-op for Electron: DB-backed storage has no in-memory session cache to clear.
     */
    clearSessionCache(playlistId: string): void {
        void playlistId;
        // Electron uses the DB as its cache layer; no in-memory state to evict.
    }

    async restoreFavoriteSnapshots(
        playlistId: string,
        state: XtreamPendingRestoreState
    ): Promise<void> {
        this.playbackService.assertSupportsAtomicReplacement();
        if (!state.preservePlaybackPositions || !state.catalogSnapshot) {
            const { prepareElectronFavoriteRestore } =
                await import('./xtream-deferred-restore');
            await prepareElectronFavoriteRestore(
                this.dbService,
                this.injector,
                playlistId,
                state
            );
        }
        await this.dbService.restoreXtreamFavoriteSnapshots(
            playlistId,
            state.favorites,
            state.favoritesRestoreId
        );
    }

    async restoreUserData(
        playlistId: string,
        restoreState: XtreamPendingRestoreState,
        options?: XtreamOperationOptions
    ): Promise<void> {
        const { restoreElectronUserData } =
            await import('./xtream-deferred-restore');
        await restoreElectronUserData(
            {
                db: this.dbService,
                playback: this.playbackService,
                pins: this.vodSourcePinService,
                injector: this.injector,
                getPlaylist: (id) => this.getPlaylist(id),
                restoreFavorites: (id, state) =>
                    this.restoreFavoriteSnapshots(id, state),
            },
            playlistId,
            restoreState,
            options
        );
    }
}
