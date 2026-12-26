import type {
    ElectronBridgeRecentItemsBatchItem,
    ElectronBridgeXtreamDeferredLiveHistory,
    ElectronBridgeXtreamFavorite,
    XtreamFavoriteRemovalRef,
} from '@iptvnator/shared/interfaces';
/**
 * Database service for Electron renderer process
 * Communicates with the main process database via IPC
 */

import { projectXtreamContentForSave } from './xtream-content-save-projection';
import { inject, Injectable, Injector } from '@angular/core';
import {
    categorySelectionClientFor,
    categorySelectionSearchPolicy,
    categorySelectionUsesServer,
    linkedCategorySelection,
    type CategorySelectionSearchTarget,
} from './category-selection/category-selection.service';
import { capturePersonalScopeGuard } from './profiles/active-scope';
import {
    isXtreamAccountPlaylist,
    isStalkerAccountPlaylist,
} from '@iptvnator/shared/interfaces';
import { PlaylistStorageBackend } from './playlist-storage-backend';
import { normalizeContentMetadataPatch } from '@iptvnator/shared/interfaces';
import type {
    ContentMetadataPatch,
    GlobalSearchPaginationOptions,
    GlobalSearchResult,
    GlobalSearchResultSource,
    PlaylistMeta,
    XtreamBackupFavoriteItem,
    XtreamBackupHiddenCategory,
    XtreamBackupRecentlyViewedItem,
    XtreamCategory,
    XtreamStartupRefreshCondition,
} from '@iptvnator/shared/interfaces';
import { createLogger } from '@iptvnator/shared/logging';

const logger = createLogger('Database');

export interface XCategoryFromDb {
    id: number;
    name: string;
    playlist_id: string;
    type: 'movies' | 'live' | 'series';
    xtream_id: number;
    /** Exact provider category ID, when recoverable without guessing. */
    rawCategoryId?: string | null;
    hidden: boolean;
    /** Parental lock index; see ParentalLockService. */
    locked: boolean;
}

export interface XtreamContent {
    id: number;
    category_id: number;
    title: string;
    rating: string;
    added: string;
    poster_url: string;
    backdrop_url?: string | null;
    // Identity a detail view recorded on the row; absent until one has been
    // opened. See ContentMetadataPatch in @iptvnator/shared/interfaces.
    tmdb_id?: number | null;
    release_year?: number | null;
    original_title?: string | null;
    epg_channel_id?: string | null;
    tv_archive?: number | null;
    tv_archive_duration?: number | null;
    direct_source?: string | null;
    xtream_id: number;
    type: string;
    added_at?: string;
    viewed_at?: string;
    position?: number | null;
}

export interface XtreamPlaylist {
    id: string;
    name: string;
    serverUrl: string;
    username: string;
    password: string;
    type: string;
    /** Projected from the row payload by `DB_GET_PLAYLIST` (issue #1562). */
    serverTimezone?: string;
    xtreamContentTypes?: import('@iptvnator/shared/interfaces').XtreamContentType[];
}

type XtreamDatabasePlaylistUpdate = {
    name?: string;
    username?: string;
    password?: string;
    userAgent?: string;
    serverUrl?: string;
    lastUpdated?: string;
    updateDate?: number;
    autoRefresh?: boolean;
    xtreamContentTypes?: import('@iptvnator/shared/interfaces').XtreamContentType[];
};

type XtreamContentStream =
    | {
          category_id: string | number;
          rating?: string | number;
          rating_imdb?: string;
          last_modified?: string;
          added?: string;
          stream_icon?: string;
          poster?: string;
          cover?: string;
          name?: string;
          title?: string;
          epg_channel_id?: string;
          tv_archive?: string | number;
          tv_archive_duration?: string | number;
          direct_source?: string;
          series_id?: string | number;
          stream_id?: string | number;
      }
    | Record<string, unknown>;

export type { GlobalSearchResult };

export interface GlobalRecentItem extends XtreamContent {
    playlist_id: string;
    playlist_name: string;
    viewed_at: string;
}

export type XtreamFavorite = ElectronBridgeXtreamFavorite;

export function missingXtreamLiveFavoriteId(
    favorites: readonly XtreamFavorite[],
    xtreamId: number | undefined
): number | undefined {
    return favorites.find(
        (row) =>
            row.type === 'live' &&
            row.xtream_id === xtreamId &&
            row.catalog_status === 'missing' &&
            row.catalog_missing_reason !== 'identity_conflict'
    )?.favorite_id;
}

export interface GlobalFavoriteItem extends XtreamFavorite {
    playlist_id: string;
    playlist_name: string;
    added_at: string;
}

export interface DbOperationEvent {
    operationId?: string;
    operation: string;
    playlistId?: string;
    status: 'started' | 'progress' | 'completed' | 'cancelled' | 'error';
    phase?: string;
    current?: number;
    total?: number;
    increment?: number;
    error?: string;
}

export interface DbOperationOptions {
    operationId?: string;
    onEvent?: (event: DbOperationEvent) => void;
}

export type XtreamImportStatus =
    'idle' | 'importing' | 'completed' | 'cancelled' | 'failed';

export function isDbAbortError(error: unknown): boolean {
    return error instanceof Error && error.name === 'AbortError';
}

export type GlobalRecentlyAddedKind = 'all' | 'vod' | 'series';

export type GlobalRecentlyAddedPlaylistType =
    'xtream' | 'stalker' | 'm3u-file' | 'm3u-text' | 'm3u-url';

export interface GlobalRecentlyAddedItem extends XtreamContent {
    playlist_id: string;
    playlist_name: string;
    added_at: string;
}

@Injectable({
    providedIn: 'root',
})
export class DatabaseService {
    private readonly playlistBackend = inject(PlaylistStorageBackend);
    private readonly injector = inject(Injector);
    private async updateDeferredHistory(
        scope?: string | ElectronBridgeRecentItemsBatchItem[]
    ): Promise<void> {
        const { updateDeferredHistory } =
            await import('./xtream-deferred-catalog-restore.service');
        updateDeferredHistory(scope);
    }
    private buildXtreamImportStateKey(
        playlistId: string,
        type: 'live' | 'movie' | 'series'
    ): string {
        return `xtream-import-status:${playlistId}:${type}`;
    }

    createOperationId(prefix = 'db-op'): string {
        return (
            globalThis.crypto?.randomUUID?.() ??
            `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2)}`
        );
    }

    supportsDbOperationEvents(): boolean {
        return typeof window.electron?.onDbOperationEvent === 'function';
    }

    supportsDbOperationCancellation(): boolean {
        return typeof window.electron?.dbCancelOperation === 'function';
    }

    async cancelOperation(operationId: string): Promise<boolean> {
        if (!operationId || !this.supportsDbOperationCancellation()) {
            return false;
        }

        try {
            const result = await window.electron.dbCancelOperation(operationId);
            return result.success;
        } catch (error) {
            logger.error('Error cancelling DB operation:', error);
            return false;
        }
    }

    private subscribeToOperation(
        operationId: string,
        operation: string,
        onEvent?: (event: DbOperationEvent) => void,
        onProgress?: (count: number) => void
    ): (() => void) | undefined {
        if (!onEvent && !onProgress) {
            return undefined;
        }

        if (window.electron.onDbOperationEvent) {
            return window.electron.onDbOperationEvent(
                (event: DbOperationEvent) => {
                    if (
                        event.operationId !== operationId ||
                        event.operation !== operation
                    ) {
                        return;
                    }

                    onEvent?.(event);

                    if (event.status === 'progress') {
                        onProgress?.(event.increment ?? event.current ?? 0);
                    }
                }
            );
        }

        if (onProgress && operation === 'save-content') {
            window.electron.onDbSaveContentProgress(onProgress);
            return () => window.electron.removeDbSaveContentProgress();
        }

        return undefined;
    }

    private async runWithOperationEvents<TResult>(
        prefix: string,
        operation: string,
        execute: (operationId: string) => Promise<TResult>,
        options?: DbOperationOptions,
        onProgress?: (count: number) => void
    ): Promise<TResult> {
        const operationId =
            options?.operationId ?? this.createOperationId(prefix);
        const unsubscribe = this.subscribeToOperation(
            operationId,
            operation,
            options?.onEvent,
            onProgress
        );

        try {
            return await execute(operationId);
        } finally {
            unsubscribe?.();
        }
    }

    /**
     * Delete a playlist and all its related data
     */
    async deletePlaylist(
        playlistId: string,
        options?: DbOperationOptions
    ): Promise<boolean> {
        try {
            if (this.playlistBackend?.kind() === 'server') {
                await this.playlistBackend
                    .documentStore()!
                    .dbDeletePlaylist(playlistId);
                return true;
            }
            await this.runWithOperationEvents(
                'db-delete-playlist',
                'delete-playlist',
                (operationId) =>
                    window.electron.dbDeletePlaylist(playlistId, operationId),
                options
            );
            return true;
        } catch (error) {
            if (!isDbAbortError(error)) {
                logger.error('Error deleting playlist:', error);
            }
            return false;
        }
    }

    /**
     * Delete all content and categories for an Xtream playlist (for refresh).
     * Keeps the playlist entry but removes all imported data.
     */
    async deleteXtreamPlaylistContent(
        playlistId: string,
        options?: DbOperationOptions & {
            contentTypes?: import('@iptvnator/shared/interfaces').XtreamContentType[];
            startupCondition?: XtreamStartupRefreshCondition;
            /**
             * Invalidate the catalog but keep its rows, so that the saves
             * that follow write only what the provider changed.
             */
            retainRows?: boolean;
        }
    ): Promise<{
        success: boolean;
        skipped?: true;
        favorites: XtreamBackupFavoriteItem[];
        recentlyViewed: XtreamBackupRecentlyViewedItem[];
        hiddenCategories: XtreamBackupHiddenCategory[];
    }> {
        return this.runWithOperationEvents(
            'db-delete-xtream-content',
            'delete-xtream-content',
            (operationId) =>
                options?.retainRows
                    ? window.electron.dbDeleteXtreamContent(
                          playlistId,
                          operationId,
                          options.contentTypes,
                          options.startupCondition,
                          true
                      )
                    : window.electron.dbDeleteXtreamContent(
                          playlistId,
                          operationId,
                          options?.contentTypes,
                          ...(options?.startupCondition === undefined
                              ? []
                              : ([options.startupCondition] as const))
                      ),
            options
        );
    }

    /**
     * Materialize saved favorites without requiring the provider catalog.
     */
    async restoreXtreamFavoriteSnapshots(
        playlistId: string,
        favorites: XtreamBackupFavoriteItem[],
        restoreId?: string
    ): Promise<void> {
        if (favorites.length === 0) return;
        const { assertXtreamFavoriteRestoreSupported } =
            await import('./xtream-pending-favorites');
        assertXtreamFavoriteRestoreSupported(window.electron);
        const result = await window.electron.dbRestoreXtreamFavorites(
            playlistId,
            favorites,
            restoreId
        );
        if (!result.success)
            throw new Error('Restoring saved favorites failed.');
    }

    async restoreXtreamUserData(
        playlistId: string,
        favorites: XtreamBackupFavoriteItem[],
        recentlyViewed: XtreamBackupRecentlyViewedItem[],
        options?: DbOperationOptions
    ): ReturnType<typeof window.electron.dbRestoreXtreamUserData> {
        return this.runWithOperationEvents(
            'db-restore-xtream-user-data',
            'restore-xtream-user-data',
            (operationId) =>
                window.electron.dbRestoreXtreamUserData(
                    playlistId,
                    favorites,
                    recentlyViewed,
                    operationId
                ),
            options
        );
    }

    async deleteAllPlaylists(options?: DbOperationOptions): Promise<boolean> {
        try {
            if (this.playlistBackend?.kind() === 'server') {
                await this.playlistBackend
                    .documentStore()!
                    .dbDeleteAllPlaylists();
                return true;
            }
            const result = await this.runWithOperationEvents(
                'db-delete-all-playlists',
                'delete-all-playlists',
                (operationId) =>
                    window.electron.dbDeleteAllPlaylists(operationId),
                options
            );
            if (!result.success) return false;
            const { XtreamDeferredCatalogRestoreService } =
                await import('./xtream-deferred-catalog-restore.service');
            new XtreamDeferredCatalogRestoreService().clearAll();
            return true;
        } catch (error) {
            if (!isDbAbortError(error)) {
                logger.error('Error deleting all playlists:', error);
            }
            return false;
        }
    }

    /**
     * Update playlist basic info
     */
    async updateXtreamPlaylist(
        playlist: Pick<XtreamPlaylist, 'id' | 'name'>
    ): Promise<boolean> {
        try {
            if (this.playlistBackend?.kind() === 'server') {
                return this.updateXtreamPlaylistDetails({
                    id: playlist.id,
                    title: playlist.name,
                });
            }
            await window.electron.dbUpdatePlaylist(playlist.id, {
                name: playlist.name,
            });
            return true;
        } catch (error) {
            logger.error('Error updating playlist:', error);
            return false;
        }
    }

    /**
     * Update playlist details including credentials
     */
    async updateXtreamPlaylistDetails(playlist: {
        id: string;
        title?: string;
        username?: string;
        password?: string;
        userAgent?: string;
        serverUrl?: string;
        updateDate?: number;
        autoRefresh?: boolean;
        xtreamContentTypes?: import('@iptvnator/shared/interfaces').XtreamContentType[];
    }): Promise<boolean> {
        try {
            if (this.playlistBackend?.kind() === 'server') {
                const store = this.playlistBackend.documentStore()!;
                const current = await store.dbGetAppPlaylist(playlist.id);
                if (!current) throw new Error('Source no longer exists');
                const { id, updateDate, ...updates } = playlist;
                void id;
                await store.dbUpsertAppPlaylist({
                    ...current,
                    ...updates,
                    ...(updateDate === undefined ? {} : { updateDate }),
                });
                return true;
            }
            const updates: XtreamDatabasePlaylistUpdate = {};
            if (playlist.title) updates.name = playlist.title;
            for (const key of ['username', 'password', 'serverUrl'] as const)
                if (playlist[key]) updates[key] = playlist[key];
            if (playlist.userAgent !== undefined)
                updates.userAgent = playlist.userAgent;
            if (playlist.autoRefresh !== undefined)
                updates.autoRefresh = playlist.autoRefresh;
            if (playlist.xtreamContentTypes !== undefined)
                updates.xtreamContentTypes = playlist.xtreamContentTypes;
            if (playlist.updateDate !== undefined) {
                updates.updateDate = playlist.updateDate;
                updates.lastUpdated = new Date(
                    playlist.updateDate
                ).toISOString();
            }

            await window.electron.dbUpdatePlaylist(playlist.id, updates);
            return true;
        } catch (error) {
            logger.error('Error updating playlist details:', error);
            return false;
        }
    }

    /**
     * Records the panel clock a successful account-info check learned, as
     * one conditional UPDATE on the row payload (issue #1562). A no-op when
     * the row no longer points at the given connection or already carries
     * the value; never reads before writing, so it cannot undo a concurrent
     * edit or upsert. Resolves `true` when the row now carries the clock.
     */
    async setXtreamPlaylistServerTimezone(
        playlistId: string,
        connection: { serverUrl: string; username: string; password: string },
        serverTimezone: string
    ): Promise<boolean> {
        if (!window.electron?.dbSetPlaylistServerTimezone) {
            return false;
        }
        try {
            await window.electron.dbSetPlaylistServerTimezone(
                playlistId,
                connection,
                serverTimezone
            );
            return true;
        } catch (error) {
            logger.error('Error persisting the portal timezone:', error);
            return false;
        }
    }

    /**
     * Check if categories exist
     */
    async hasXtreamCategories(
        playlistId: string,
        type: 'live' | 'movies' | 'series'
    ): Promise<boolean> {
        return await window.electron.dbHasCategories(playlistId, type);
    }

    /**
     * Get categories for a playlist
     */
    async getXtreamCategories(
        playlistId: string,
        type: 'live' | 'movies' | 'series'
    ): Promise<XCategoryFromDb[]> {
        const requireScope = capturePersonalScopeGuard();
        const selection = await linkedCategorySelection(this.injector, {
            sourceId: playlistId,
            provider: 'xtream',
            section: type === 'movies' ? 'movie' : type,
        });
        const rows = selection
            ? await window.electron.dbGetCategories(playlistId, type, selection)
            : await window.electron.dbGetCategories(playlistId, type);
        requireScope();
        return rows;
    }

    /**
     * Save categories in bulk
     * Optionally accepts hidden category xtreamIds to restore visibility preferences
     */
    async saveXtreamCategories(
        playlistId: string,
        categories: XtreamCategory[],
        type: 'live' | 'movies' | 'series',
        hiddenCategoryXtreamIds?: number[],
        lockedCategoryXtreamIds?: number[],
        retainedCategoryIds?: [number, number][]
    ): Promise<void> {
        await window.electron.dbSaveCategories(
            playlistId,
            categories,
            type,
            hiddenCategoryXtreamIds,
            lockedCategoryXtreamIds,
            ...(retainedCategoryIds ? ([retainedCategoryIds] as const) : [])
        );
    }

    /**
     * Re-stamps the parental lock index of one playlist/type from provider
     * category ids. False when the bridge is missing or the write failed.
     */
    async setCategoryLocks(
        playlistId: string,
        type: 'live' | 'movies' | 'series',
        lockedXtreamIds: number[]
    ): Promise<boolean> {
        if (typeof window.electron?.dbSetCategoryLocks !== 'function') {
            return false;
        }
        try {
            await window.electron.dbSetCategoryLocks(
                playlistId,
                type,
                lockedXtreamIds
            );
            return true;
        } catch (error) {
            logger.error('Error updating category locks:', error);
            return false;
        }
    }

    /**
     * Get all categories for a playlist (including hidden, for management dialog)
     */
    async getAllXtreamCategories(
        playlistId: string,
        type: 'live' | 'movies' | 'series'
    ): Promise<XCategoryFromDb[]> {
        return await window.electron.dbGetAllCategories(playlistId, type);
    }

    /**
     * Update category visibility (show/hide categories)
     */
    async updateCategoryVisibility(
        categoryIds: number[],
        hidden: boolean,
        explicit?: boolean
    ): Promise<boolean> {
        try {
            const result = await window.electron.dbUpdateCategoryVisibility(
                categoryIds,
                hidden,
                explicit
            );
            return (
                result.success &&
                (!explicit || result.explicitRecorded === true)
            );
        } catch (error) {
            logger.error('Error updating category visibility:', error);
            return false;
        }
    }

    /**
     * Check if content exists
     */
    async hasXtreamContent(
        playlistId: string,
        type: 'live' | 'movie' | 'series'
    ): Promise<boolean> {
        return await window.electron.dbHasContent(playlistId, type);
    }

    /**
     * Get content for a playlist
     */
    async getXtreamContent(
        playlistId: string,
        type: 'live' | 'movie' | 'series'
    ): Promise<XtreamContent[]> {
        const requireScope = capturePersonalScopeGuard();
        const selection = await linkedCategorySelection(this.injector, {
            sourceId: playlistId,
            provider: 'xtream',
            section: type,
        });
        const rows = selection
            ? await window.electron.dbGetContent(playlistId, type, selection)
            : await (
                  await import('./xtream-content-read-join')
              ).readXtreamContent(window.electron, playlistId, type);
        requireScope();
        return rows;
    }

    /**
     * The first rows of a saved movie or series list, in the order the
     * catalog view shows when nothing else is chosen. Empty while the type's
     * import has not completed, and on a bridge without the read.
     */
    async getXtreamContentHead(
        playlistId: string,
        type: 'movie' | 'series',
        limit: number
    ): Promise<XtreamContent[]> {
        if (typeof window.electron?.dbGetContentHead !== 'function') {
            return [];
        }
        const requireScope = capturePersonalScopeGuard();
        const target = {
            sourceId: playlistId,
            provider: 'xtream' as const,
            section: type,
        };
        const client = categorySelectionClientFor(this.injector);
        const linked = client?.supports(playlistId) === true;
        const selection = linked ? await client!.read(target) : undefined;
        const stamp = linked ? client!.catalogHeadStamp(target) : undefined;
        requireScope();
        if (linked && (!selection || !stamp)) return [];
        const rows =
            selection && categorySelectionUsesServer(selection)
                ? await window.electron.dbGetContentHead(
                      playlistId,
                      type,
                      limit,
                      selection
                  )
                : await window.electron.dbGetContentHead(
                      playlistId,
                      type,
                      limit
                  );
        requireScope();
        const current = categorySelectionClientFor(this.injector);
        if (
            (current?.supports(playlistId) === true) !== linked ||
            (linked && current?.catalogHeadStamp(target) !== stamp)
        )
            return [];
        return rows;
    }

    /**
     * Save content in bulk
     */
    async saveXtreamContent(
        playlistId: string,
        streams: XtreamContentStream[],
        type: 'live' | 'movie' | 'series',
        onProgress?: (count: number) => void,
        options?: DbOperationOptions
    ): Promise<number> {
        try {
            const result = await this.runWithOperationEvents(
                'db-save-content',
                'save-content',
                (operationId) =>
                    window.electron.dbSaveContent(
                        playlistId,
                        projectXtreamContentForSave(streams),
                        type,
                        operationId
                    ),
                options,
                onProgress
            );
            return (result as { count: number }).count;
        } catch (error) {
            if (!isDbAbortError(error)) {
                logger.error('Error saving Xtream content:', error);
            }
            throw error;
        }
    }

    async clearXtreamImportCache(
        playlistId: string,
        type: 'live' | 'movie' | 'series'
    ): Promise<boolean> {
        if (typeof window.electron?.dbClearXtreamImportCache !== 'function') {
            return false;
        }

        try {
            await window.electron.dbClearXtreamImportCache(playlistId, type);
            return true;
        } catch (error) {
            logger.error('Error clearing Xtream import cache:', error);
            return false;
        }
    }

    async getAppState(key: string): Promise<string | null> {
        return (await this.readAppState(key))?.value ?? null;
    }

    /**
     * Like {@link getAppState}, but a failed read (no bridge, rejected IPC)
     * comes back as `null` instead of looking like an absent key.
     */
    async readAppState(key: string): Promise<{ value: string | null } | null> {
        if (typeof window.electron?.dbGetAppState !== 'function') {
            return null;
        }

        try {
            return { value: await window.electron.dbGetAppState(key) };
        } catch (error) {
            logger.error('Error getting app state:', error);
            return null;
        }
    }

    async setAppState(key: string, value: string): Promise<boolean> {
        if (typeof window.electron?.dbSetAppState !== 'function') {
            return false;
        }

        try {
            await window.electron.dbSetAppState(key, value);
            return true;
        } catch (error) {
            logger.error('Error setting app state:', error);
            return false;
        }
    }

    async getXtreamImportStatus(
        playlistId: string,
        type: 'live' | 'movie' | 'series'
    ): Promise<XtreamImportStatus> {
        const value = await this.getAppState(
            this.buildXtreamImportStateKey(playlistId, type)
        );

        switch (value) {
            case 'importing':
            case 'completed':
            case 'cancelled':
            case 'failed':
            case 'idle':
                return value;
            default:
                return 'idle';
        }
    }

    async setXtreamImportStatus(
        playlistId: string,
        type: 'live' | 'movie' | 'series',
        status: XtreamImportStatus
    ): Promise<boolean> {
        return this.setAppState(
            this.buildXtreamImportStateKey(playlistId, type),
            status
        );
    }

    /**
     * Search content within a playlist
     */
    async searchXtreamContent(
        playlistId: string,
        searchTerm: string,
        types: string[],
        excludeHidden?: boolean
    ): Promise<XtreamContent[]> {
        const requireScope = capturePersonalScopeGuard();
        const targets: CategorySelectionSearchTarget[] = types
            .filter(
                (type): type is 'live' | 'movie' | 'series' =>
                    type === 'live' || type === 'movie' || type === 'series'
            )
            .map((section) => ({
                sourceId: playlistId,
                provider: 'xtream',
                section,
            }));
        const policy = await categorySelectionSearchPolicy(
            this.injector,
            targets
        );
        const rows = policy
            ? await window.electron.dbSearchContent(
                  playlistId,
                  searchTerm,
                  types,
                  true,
                  policy
              )
            : await window.electron.dbSearchContent(
                  playlistId,
                  searchTerm,
                  types,
                  excludeHidden
              );
        requireScope();
        return rows;
    }

    /**
     * Global search across all playlists
     */
    async globalSearchContent(
        searchTerm: string,
        types: string[],
        excludeHidden?: boolean,
        sources?: GlobalSearchResultSource[],
        options?: GlobalSearchPaginationOptions
    ): Promise<GlobalSearchResult[]> {
        const requireScope = capturePersonalScopeGuard();
        const client = categorySelectionClientFor(this.injector);
        let policy: Awaited<ReturnType<typeof categorySelectionSearchPolicy>>;
        if (client) {
            const metas = await this.playlistBackend
                .documentStore()
                ?.dbGetAppPlaylistMetas?.();
            if (!metas)
                throw new Error('Category selection sources unavailable');
            const sections = types.filter(
                (type): type is 'live' | 'movie' | 'series' =>
                    type === 'live' || type === 'movie' || type === 'series'
            );
            const targets: CategorySelectionSearchTarget[] = [];
            for (const meta of metas) {
                if (isStalkerAccountPlaylist(meta)) continue;
                const provider = isXtreamAccountPlaylist(meta)
                    ? 'xtream'
                    : 'm3u';
                if (sources && !sources.includes(provider)) continue;
                for (const section of provider === 'm3u'
                    ? (['live'] as const)
                    : sections)
                    targets.push({ sourceId: meta._id, provider, section });
            }
            policy = await categorySelectionSearchPolicy(
                this.injector,
                targets
            );
        }
        requireScope();
        const rows = await window.electron.dbGlobalSearch(
            searchTerm,
            types,
            policy ? true : excludeHidden,
            sources,
            policy ? { ...options, ...policy } : options
        );
        requireScope();
        return rows;
    }

    /**
     * Get recently added VOD and series items across all Xtream playlists.
     * When `playlistType` is supplied, the LIMIT window is applied only to
     * rows from playlists of that type, so Xtream items cannot be squeezed
     * out by newer M3U/Stalker content.
     */
    async getGlobalRecentlyAdded(
        kind: GlobalRecentlyAddedKind,
        limit = 200,
        playlistType?: GlobalRecentlyAddedPlaylistType
    ): Promise<GlobalRecentlyAddedItem[]> {
        try {
            const items = await window.electron.dbGetGlobalRecentlyAdded(
                kind,
                limit,
                playlistType
            );
            return items || [];
        } catch (error) {
            logger.error('Error getting global recently added items:', error);
            return [];
        }
    }

    /**
     * Get recently viewed items
     */
    async getGlobalRecentlyViewed(): Promise<GlobalRecentItem[]> {
        if (typeof window.electron?.dbGetRecentlyViewed !== 'function') {
            return [];
        }

        try {
            const items = await window.electron.dbGetRecentlyViewed();
            return items || [];
        } catch (error) {
            logger.error('Error getting recently viewed:', error);
            return [];
        }
    }

    /**
     * Get global favorites across all playlists
     */
    async getGlobalFavorites(): Promise<GlobalFavoriteItem[]> {
        if (typeof window.electron?.dbGetGlobalFavorites !== 'function') {
            return [];
        }

        try {
            await materializePendingXtreamFavorites(
                window.electron,
                undefined,
                'continue'
            );
            const items = await window.electron.dbGetGlobalFavorites();
            return items || [];
        } catch (error) {
            logger.error('Error getting global favorites:', error);
            return [];
        }
    }

    /**
     * Get global favorites across all playlists (all content types)
     */
    async getAllGlobalFavorites(): Promise<GlobalFavoriteItem[]> {
        if (typeof window.electron?.dbGetAllGlobalFavorites !== 'function') {
            return [];
        }

        try {
            await materializePendingXtreamFavorites(
                window.electron,
                undefined,
                'continue'
            );
            const items = await window.electron.dbGetAllGlobalFavorites();
            return items || [];
        } catch (error) {
            logger.error('Error getting all global favorites:', error);
            return [];
        }
    }

    /**
     * Clear recently viewed items
     */
    async clearGlobalRecentlyViewed(): Promise<void> {
        if (typeof window.electron?.dbClearRecentlyViewed !== 'function') {
            return;
        }

        try {
            await this.updateDeferredHistory();
            await window.electron.dbClearRecentlyViewed();
        } catch (error) {
            logger.error('Error clearing recently viewed:', error);
            throw error;
        }
    }

    /**
     * Get playlist by ID
     */
    async getPlaylistById(playlistId: string): Promise<XtreamPlaylist | null> {
        return await window.electron.dbGetPlaylist(playlistId);
    }

    /**
     * Create a new playlist
     */
    async createPlaylist(playlist: PlaylistMeta): Promise<void> {
        if (this.playlistBackend?.kind() === 'server') {
            const store = this.playlistBackend.documentStore()!;
            if (!(await store.dbGetAppPlaylist(playlist._id)))
                throw new Error('Source no longer exists');
            return;
        }
        await window.electron.dbCreatePlaylist({
            id: playlist._id,
            name: playlist.title,
            serverUrl: playlist.serverUrl,
            username: playlist.username,
            password: playlist.password,
            type: 'xtream',
        });
    }

    /**
     * Add content to favorites.
     * @param backdropUrl optionally persisted to `content.backdrop_url` when
     * the row doesn't already have one. Lets the dashboard hero surface a
     * cinematic backdrop without a separate round-trip.
     */
    async addToFavorites(
        contentId: number,
        playlistId: string,
        backdropUrl?: string
    ): Promise<boolean> {
        if (typeof window.electron?.dbAddFavorite !== 'function') {
            return false;
        }
        try {
            await this.addToFavoritesOrThrow(
                contentId,
                playlistId,
                backdropUrl
            );
            return true;
        } catch (error) {
            logger.error('Error adding to favorites:', error);
            return false;
        }
    }

    /** User-triggered saves must expose a rejected write to the detail toggle. */
    async addToFavoritesOrThrow(
        contentId: number,
        playlistId: string,
        backdropUrl?: string
    ): Promise<void> {
        if (typeof window.electron?.dbAddFavorite !== 'function') {
            throw new Error('Favorite storage is unavailable');
        }
        const result = await window.electron.dbAddFavorite(
            contentId,
            playlistId,
            backdropUrl
        );
        if (!result.success) {
            throw new Error(result.error ?? 'Favorite could not be saved');
        }
    }

    /**
     * Remove content from favorites
     */
    async removeFromFavorites(
        contentId: XtreamFavoriteRemovalRef,
        playlistId: string
    ): Promise<boolean> {
        if (typeof window.electron?.dbRemoveFavorite !== 'function') {
            return false;
        }

        try {
            const result = await window.electron.dbRemoveFavorite(
                contentId,
                playlistId
            );
            return result.success;
        } catch (error) {
            logger.error('Error removing from favorites:', error);
            return false;
        }
    }

    /**
     * Check if content is favorited
     */
    async isFavorite(contentId: number, playlistId: string): Promise<boolean> {
        if (typeof window.electron?.dbIsFavorite !== 'function') {
            return false;
        }

        try {
            return await window.electron.dbIsFavorite(contentId, playlistId);
        } catch (error) {
            logger.error('Error checking favorite:', error);
            return false;
        }
    }

    /** Backup reads must fail rather than export an empty list after an IPC error. */
    async getFavoritesOrThrow(playlistId: string): Promise<XtreamFavorite[]> {
        await materializePendingXtreamFavorites(window.electron, playlistId);
        return window.electron.dbGetFavoritesForBackup(playlistId);
    }

    async getFavorites(playlistId: string): Promise<XtreamFavorite[]> {
        if (typeof window.electron?.dbGetFavorites !== 'function') {
            return [];
        }

        try {
            await materializePendingXtreamFavorites(
                window.electron,
                playlistId,
                'continue'
            );
            return await window.electron.dbGetFavorites(playlistId);
        } catch (error) {
            logger.error('Error getting favorites:', error);
            return [];
        }
    }

    /** Recovery snapshots must read all history or fail, never silently truncate it. */
    async getRecentItemsOrThrow(playlistId: string): Promise<XtreamContent[]> {
        if (typeof window.electron?.dbGetRecentItems !== 'function')
            throw new Error('History storage unavailable.');
        const rows = await window.electron.dbGetRecentItems(playlistId, {
            all: true,
        });
        if (!Array.isArray(rows))
            throw new Error('History storage returned invalid data.');
        return rows;
    }

    async getRecentItems(playlistId: string): Promise<XtreamContent[]> {
        if (typeof window.electron?.dbGetRecentItems !== 'function') {
            return [];
        }

        try {
            return await window.electron.dbGetRecentItems(playlistId);
        } catch (error) {
            logger.error('Error getting recent items:', error);
            return [];
        }
    }

    /**
     * Add item to recently viewed. See `addToFavorites` for `backdropUrl`.
     */
    async addRecentItem(
        contentId: number,
        playlistId: string,
        backdropUrl?: string,
        viewedAt?: string
    ): Promise<boolean> {
        if (typeof window.electron?.dbAddRecentItem !== 'function') {
            return false;
        }

        try {
            await window.electron.dbAddRecentItem(
                contentId,
                playlistId,
                backdropUrl,
                ...(viewedAt === undefined ? [] : [viewedAt])
            );
            return true;
        } catch (error) {
            logger.error('Error adding recent item:', error);
            return false;
        }
    }

    async deferLiveHistory(
        playlistId: string,
        item: ElectronBridgeXtreamDeferredLiveHistory
    ): Promise<boolean> {
        try {
            const result = await window.electron?.dbDeferXtreamLiveHistory?.(
                playlistId,
                item
            );
            return result?.success === true;
        } catch {
            logger.error('Could not retain the confirmed live playback.');
            return false;
        }
    }

    /**
     * Persist what a detail view learned onto an Xtream content row — the
     * backdrop, and the identity that lets the dashboard repeat this view's
     * TMDB lookup — without touching recently viewed ordering or timestamps.
     */
    async setContentMetadataIfMissing(
        contentId: number,
        patch?: ContentMetadataPatch
    ): Promise<boolean> {
        const normalized = normalizeContentMetadataPatch(patch);
        if (!normalized) {
            return true;
        }

        if (!window.electron?.dbSetContentMetadataIfMissing) {
            return true;
        }

        try {
            await window.electron.dbSetContentMetadataIfMissing(
                contentId,
                normalized
            );
            return true;
        } catch (error) {
            logger.error('Error backfilling content metadata:', error);
            return false;
        }
    }

    /**
     * Clear recently viewed for a specific playlist
     */
    async clearPlaylistRecentItems(playlistId: string): Promise<boolean> {
        if (typeof window.electron?.dbClearPlaylistRecentItems !== 'function') {
            return false;
        }

        try {
            await this.updateDeferredHistory(playlistId);
            await window.electron.dbClearPlaylistRecentItems(playlistId);
            return true;
        } catch (error) {
            logger.error('Error clearing playlist recent items:', error);
            return false;
        }
    }

    /**
     * Remove specific item from recently viewed
     */
    async removeRecentItem(
        contentId: number,
        playlistId: string
    ): Promise<boolean> {
        if (typeof window.electron?.dbRemoveRecentItem !== 'function') {
            return false;
        }

        try {
            await window.electron.dbRemoveRecentItem(contentId, playlistId);
            return true;
        } catch (error) {
            logger.error('Error removing recent item:', error);
            return false;
        }
    }

    async removeRecentItemsBatch(
        items: ElectronBridgeRecentItemsBatchItem[]
    ): Promise<boolean> {
        if (items.length === 0) {
            return true;
        }
        if (typeof window.electron?.dbRemoveRecentItemsBatch !== 'function') {
            return false;
        }

        try {
            if (items.some((item) => 'liveXtreamId' in item))
                await this.updateDeferredHistory(items);
            const result =
                await window.electron.dbRemoveRecentItemsBatch(items);
            return result?.success !== false;
        } catch (error) {
            logger.error('Error removing recent items batch:', error);
            return false;
        }
    }

    /**
     * Get content by xtream ID
     */
    async getContentByXtreamId(
        xtreamId: number,
        playlistId: string,
        contentType?: 'live' | 'movie' | 'series',
        identity?: ContentMetadataPatch,
        categoryId?: number,
        excludeLocked?: boolean,
        fallbackToUniqueCategory?: boolean
    ): Promise<XtreamContent | null> {
        if (typeof window.electron?.dbGetContentByXtreamId !== 'function') {
            return null;
        }

        const normalized = normalizeContentMetadataPatch(identity);
        const selector =
            normalized &&
            (normalized.tmdbId != null || normalized.releaseYear != null)
                ? {
                      ...(normalized.tmdbId != null
                          ? { tmdbId: normalized.tmdbId }
                          : {}),
                      ...(normalized.releaseYear != null
                          ? { releaseYear: normalized.releaseYear }
                          : {}),
                  }
                : undefined;
        try {
            const args: Parameters<
                typeof window.electron.dbGetContentByXtreamId
            > = [xtreamId, playlistId, contentType];
            if (selector) args[3] = selector;
            if (categoryId !== undefined) args[4] = categoryId;
            if (excludeLocked) args[5] = true;
            if (fallbackToUniqueCategory) args[6] = true;
            return await window.electron.dbGetContentByXtreamId(...args);
        } catch (error) {
            logger.error('Error getting content by xtream ID:', error);
            return null;
        }
    }
}

/** Defer legacy conversion code until a favorites operation actually needs it. */
async function materializePendingXtreamFavorites(
    ...args: Parameters<
        typeof import('./xtream-pending-favorites').materializePendingXtreamFavorites
    >
): Promise<void> {
    const converter = await import('./xtream-pending-favorites');
    return converter.materializePendingXtreamFavorites(...args);
}
