import {
    activePersonalScope,
    capturePersonalScopeGuard,
} from './profiles/active-scope';
import {
    applyM3uFavoriteMutation,
    type M3uFavoriteMutation,
    type M3uFavoriteState,
    type M3uHistoryState,
} from '@iptvnator/shared/interfaces';
import {
    HISTORY_PLAYLIST_BRIDGE,
    type HistoryPlaylistAction,
} from '../history-events';
import {
    FAVORITES_PLAYLIST_BRIDGE,
    M3U_FAVORITE_ADDRESS_MOVES,
    mutateFavoritePlaylist,
} from '../favorites-events';
import {
    DatabaseService,
    type DbOperationOptions,
} from './database-electron.service';
import { SourceHealthEvidenceService } from './source-health-evidence.service';
import { inject, Injectable } from '@angular/core';
import { NotificationService } from './notifications/notification.service';
import {
    createPlaylistObject,
    resolvePlaylistEpgSourceState,
} from '@iptvnator/shared/m3u-utils';
import { DBMode, NgxIndexedDBService } from 'ngx-indexed-db';
import {
    combineLatest,
    concatMap,
    defer,
    firstValueFrom,
    from,
    map,
    Observable,
    of,
    switchMap,
    tap,
} from 'rxjs';
import {
    DbStores,
    isM3uRecentlyViewedItem,
    M3uFavoriteChannel,
    M3uFavoritesDocument,
    M3uRecentlyViewedItem,
    Playlist,
    type PlaylistMeta,
    PlaylistMetaUpdate,
    PlaylistRecentlyViewedItem,
    PlaylistRecentIdentity,
    PlaylistUpdateState,
    applyStalkerCategoryVisibility,
    emptyChannelVisibility,
    type ChannelVisibilityState,
    isFullStalkerPortalPlaylist,
    type StalkerCategoryVisibilityChanges,
    StalkerPortalItem,
    withExplicitStalkerPortalFlag,
} from '@iptvnator/shared/interfaces';
import { stalkerSessionFingerprint } from '@iptvnator/shared/interfaces/stalker-session';
import { PLAYLIST_DELETE_CLEANUP } from './playlist-delete-cleanup.token';
import {
    runWithPlaylistAuthorityMutation,
    holdsPlaylistAuthority,
    runWithPlaylistAuthorityReset,
} from './playlist-cross-context-lock';
import {
    PlaylistDocumentStore,
    PlaylistStorageBackend,
    PlaylistWriteConflict,
} from './playlist-storage-backend';

const SQLITE_PLAYLIST_MIGRATION_FLAG = 'm3u-playlists-indexeddb-to-sqlite-v1';
const STALKER_PLAYLIST_METADATA_MIGRATION_FLAG =
    'm3u-playlists-stalker-metadata-v1';

import type { PortalFavoriteItem } from './playlist-favorites';
import { createLogger } from '@iptvnator/shared/logging';

const logger = createLogger('Playlists');

type PlaylistRawItem = {
    raw?: string;
};

type AddManyPlaylistsResult = Playlist[] | IDBValidKey[];

type PlaylistParserModule = Partial<typeof import('iptv-playlist-parser')> & {
    default?: Partial<typeof import('iptv-playlist-parser')>;
};

export function resolvePlaylistParser(parserModule: PlaylistParserModule) {
    const parse = parserModule.parse ?? parserModule.default?.parse;

    if (!parse) {
        throw new Error('iptv-playlist-parser parse export was not found');
    }

    return parse;
}

@Injectable({
    providedIn: 'root',
})
export class PlaylistsService {
    private readonly historySync = inject(HISTORY_PLAYLIST_BRIDGE);
    private readonly favoriteSync = inject(FAVORITES_PLAYLIST_BRIDGE);
    private readonly favoriteAddressMoves = inject(M3U_FAVORITE_ADDRESS_MOVES);
    private readonly healthEvidence = inject(SourceHealthEvidenceService, {
        optional: true,
    });
    private readonly dbService = inject(NgxIndexedDBService);
    private readonly databaseService = inject(DatabaseService);
    private readonly notifications = inject(NotificationService);
    private readonly storageBackend = inject(PlaylistStorageBackend);
    private readonly playlistDeleteCleanups =
        inject(PLAYLIST_DELETE_CLEANUP, { optional: true }) ?? [];
    private electronMigrationPromise: Promise<void> | null = null;
    // Startup reads the inventory twice at once (the playlist effect and the
    // XMLTV source reconciliation); both share one worker round trip. Only the
    // first read is shared, while the startup screen still hides every action
    // that writes playlists (other services write them too, e.g. the settings
    // reset); it ends when that read settles or a write here starts (null).
    private startupMetas?: Promise<Playlist[]> | null;
    private indexedDbMigrationPromise: Promise<void> | null = null;
    private readonly playlistWriteQueues = new Map<string, Promise<unknown>>();
    /** "Remove all" in progress: every playlist write waits for it. */
    private deletingAll: Promise<void> = Promise.resolve();
    /** Delete All runs in progress (see serializePlaylistWrite). */
    private resets = 0;

    /** Electron bridge or server store; `null` means IndexedDB. */
    private get documentStore(): PlaylistDocumentStore | null {
        return this.storageBackend.documentStore();
    }

    private get usesDocumentStore(): boolean {
        return this.storageBackend.kind() !== 'indexeddb';
    }

    /** Desktop-only paths: legacy IndexedDB import, worker deletion. */
    private get usesElectronStorage(): boolean {
        return this.storageBackend.kind() === 'electron';
    }

    private runOnSqlite<T>(operation: () => Promise<T>) {
        return from(
            this.ensureElectronPlaylistMigrations().then(() => operation())
        );
    }

    private runOnIndexedDb<T>(operation: () => Promise<T>) {
        return from(
            this.ensureIndexedDbPlaylistMigrations().then(() => operation())
        );
    }

    private async ensureElectronPlaylistMigrations(): Promise<void> {
        if (!this.usesDocumentStore) {
            return;
        }

        if (!this.electronMigrationPromise) {
            this.electronMigrationPromise = (async () => {
                if (this.usesElectronStorage) {
                    await this.migrateIndexedDbPlaylistsToSqlite();
                    await this.documentStore?.dbRecoverLegacyPlaylists?.();
                }
                // Server rows too, once per server: a desktop database
                // copied to the server can predate this migration.
                await this.migrateStalkerPlaylistMetadataInSqlite();
            })().catch((error) => {
                this.electronMigrationPromise = null;
                throw error;
            });
        }

        return this.electronMigrationPromise;
    }

    private async ensureIndexedDbPlaylistMigrations(): Promise<void> {
        if (this.usesDocumentStore) {
            return;
        }

        if (!this.indexedDbMigrationPromise) {
            this.indexedDbMigrationPromise =
                this.migrateStalkerPlaylistMetadataInIndexedDb();
        }

        return this.indexedDbMigrationPromise;
    }

    private toPlaylistMeta(playlist: Playlist): Playlist {
        const playlistMeta = { ...playlist };
        delete playlistMeta.playlist;
        delete playlistMeta.items;
        delete playlistMeta.header;
        return playlistMeta;
    }

    private toAutoUpdatePlaylistMeta(playlist: Playlist): Playlist {
        const playlistMeta = this.toPlaylistMeta(playlist);
        delete playlistMeta.favorites;
        return playlistMeta;
    }

    private async migrateIndexedDbPlaylistsToSqlite(): Promise<void> {
        const store = this.documentStore;
        if (!store?.dbMigrateAppPlaylists) return;
        if ((await store.dbGetAppState(SQLITE_PLAYLIST_MIGRATION_FLAG)) === '1')
            return;
        const playlists = await firstValueFrom(
            this.dbService.getAll<Playlist>(DbStores.Playlists)
        );
        if (playlists.length) {
            // The worker commits rows and the receipt atomically. Keep the
            // original IndexedDB as a recovery source, even after success.
            await store.dbMigrateAppPlaylists(playlists);
        } else {
            await store.dbSetAppState(SQLITE_PLAYLIST_MIGRATION_FLAG, '1');
        }
    }

    private createSqliteFallbackPlaylist(
        playlist: Partial<Playlist> & { _id?: string; id?: string }
    ): Playlist {
        const id = String(playlist._id ?? playlist.id ?? '');
        return {
            ...playlist,
            _id: id,
            title: playlist.title ?? '',
            count: Number(playlist.count ?? 0),
            importDate: playlist.importDate ?? new Date().toISOString(),
            lastUsage: playlist.lastUsage ?? new Date().toISOString(),
            favorites: playlist.favorites ?? [],
            recentlyViewed: playlist.recentlyViewed ?? [],
            autoRefresh: Boolean(playlist.autoRefresh),
            playlist: playlist.playlist,
            url: playlist.url,
            filePath: playlist.filePath,
            epgUrls: playlist.epgUrls ?? [],
            detectedEpgUrls: playlist.detectedEpgUrls ?? [],
            manualEpgUrls: playlist.manualEpgUrls ?? [],
            disabledEpgUrls: playlist.disabledEpgUrls ?? [],
            userAgent: playlist.userAgent,
            referrer: playlist.referrer,
            origin: playlist.origin,
            updateDate: playlist.updateDate,
            updateState: playlist.updateState,
            position: playlist.position,
            serverUrl: playlist.serverUrl,
            xtreamContentTypes: playlist.xtreamContentTypes,
            username: playlist.username,
            password: playlist.password,
            macAddress: playlist.macAddress,
            portalUrl: playlist.portalUrl,
            stalkerSerialNumber: playlist.stalkerSerialNumber,
            stalkerDeviceId1: playlist.stalkerDeviceId1,
            stalkerDeviceId2: playlist.stalkerDeviceId2,
            stalkerSignature1: playlist.stalkerSignature1,
            stalkerSignature2: playlist.stalkerSignature2,
            isFullStalkerPortal: playlist.isFullStalkerPortal,
            stalkerToken: playlist.stalkerToken,
            // Without these the Electron cold read loses the persisted
            // cadence AND the identity the token was negotiated for, so the
            // mismatch check cannot run and the watchdog falls back to the
            // default.
            stalkerSessionIdentity: playlist.stalkerSessionIdentity,
            stalkerWatchdogTimeout: playlist.stalkerWatchdogTimeout,
            stalkerTimeslot: playlist.stalkerTimeslot,
            stalkerAccountInfo: playlist.stalkerAccountInfo,
        } as Playlist;
    }

    private collectStalkerMetadataMigrationUpdates(
        playlists: Playlist[]
    ): Playlist[] {
        const updates: Playlist[] = [];
        for (const playlist of playlists) {
            const migrated = withExplicitStalkerPortalFlag(playlist);
            if (migrated !== playlist) {
                updates.push(migrated);
            }
        }
        return updates;
    }

    private readIndexedDbMigrationFlag(key: string): string | null {
        try {
            const value = localStorage.getItem(key);
            return value && value.trim().length > 0 ? value : null;
        } catch {
            return null;
        }
    }

    private writeIndexedDbMigrationFlag(key: string): void {
        try {
            localStorage.setItem(key, '1');
        } catch {
            // Ignore storage write failures.
        }
    }

    private async migrateStalkerPlaylistMetadataInSqlite(): Promise<void> {
        try {
            const store = this.documentStore;
            if (!store) {
                return;
            }

            const alreadyMigrated = await store.dbGetAppState(
                STALKER_PLAYLIST_METADATA_MIGRATION_FLAG
            );
            if (alreadyMigrated === '1') {
                return;
            }

            // Read lightweight metadata first so large M3U payloads are never
            // deserialized during startup migration when no Stalker sources
            // need updating; fall back to full rows if metas API is absent.
            const isServer = this.storageBackend.kind() === 'server';
            const rows = (
                store.dbGetAppPlaylistMetas
                    ? await store.dbGetAppPlaylistMetas()
                    : await store.dbGetAppPlaylists()
            ) as Playlist[];
            const updates = this.collectStalkerMetadataMigrationUpdates(rows);

            if (isServer || store.dbGetAppPlaylistMetas) {
                const toSave: Playlist[] = [];
                for (const { _id } of updates) {
                    const fresh = await store.dbGetAppPlaylist(_id);
                    const migrated =
                        fresh && withExplicitStalkerPortalFlag(fresh);
                    if (!migrated || migrated === fresh) {
                        continue;
                    }
                    if (isServer) {
                        await store.dbUpsertAppPlaylist(migrated);
                    } else {
                        toSave.push(migrated);
                    }
                }
                if (toSave.length > 0) {
                    await store.dbUpsertAppPlaylists(toSave);
                }
            } else if (updates.length > 0) {
                await store.dbUpsertAppPlaylists(updates);
            }

            await store.dbSetAppState(
                STALKER_PLAYLIST_METADATA_MIGRATION_FLAG,
                '1'
            );
        } catch (error) {
            logger.error(
                'Failed to migrate Stalker playlist metadata in SQLite:',
                error
            );
        }
    }

    private async migrateStalkerPlaylistMetadataInIndexedDb(): Promise<void> {
        try {
            if (
                this.readIndexedDbMigrationFlag(
                    STALKER_PLAYLIST_METADATA_MIGRATION_FLAG
                ) === '1'
            ) {
                return;
            }

            await new Promise<void>((resolve, reject) => {
                this.dbService
                    .openCursor<Playlist>({
                        storeName: DbStores.Playlists,
                        mode: DBMode.readwrite,
                    })
                    .subscribe({
                        next: (cursor) => {
                            try {
                                const migratedPlaylist =
                                    withExplicitStalkerPortalFlag(cursor.value);
                                if (migratedPlaylist !== cursor.value) {
                                    cursor.update(migratedPlaylist);
                                }
                                cursor.continue();
                            } catch (error) {
                                cursor.request.transaction?.abort();
                                reject(error);
                            }
                        },
                        error: reject,
                        complete: resolve,
                    });
            });

            this.writeIndexedDbMigrationFlag(
                STALKER_PLAYLIST_METADATA_MIGRATION_FLAG
            );
        } catch (error) {
            logger.error(
                'Failed to migrate Stalker playlist metadata in IndexedDB:',
                error
            );
        }
    }

    private upsertSqlitePlaylist(playlist: Playlist, operationId?: string) {
        return this.runOnSqlite(async () => {
            const store = this.documentStore;
            if (!store) {
                return playlist;
            }

            this.startupMetas = null;
            let saved: Awaited<
                ReturnType<PlaylistDocumentStore['dbUpsertAppPlaylist']>
            >;
            if (operationId === undefined) {
                saved = await store.dbUpsertAppPlaylist(playlist);
            } else {
                saved = await store.dbUpsertAppPlaylist(playlist, operationId);
            }
            this.healthEvidence?.connections.next({
                id: playlist._id,
                playlist,
            });
            return saved?.playlist ?? playlist;
        });
    }

    private upsertManySqlitePlaylists(playlists: Playlist[]) {
        return this.runOnSqlite(async () => {
            const store = this.documentStore;
            if (!store) {
                return playlists;
            }

            this.startupMetas = null;
            await store.dbUpsertAppPlaylists(playlists);
            playlists.forEach((playlist) =>
                this.healthEvidence?.connections.next({
                    id: playlist._id,
                    playlist,
                })
            );
            return playlists;
        });
    }

    // Every playlist mutation reads the row, patches it in memory, and writes
    // the whole row back. Overlapping mutations on the same playlist would be
    // last-write-wins, so all of them are chained per playlist id here.
    private serializePlaylistWrite<T>(
        playlistId: string,
        operation: () => Promise<T>
    ): Observable<T> {
        return defer(() => {
            // While Delete All runs, a write waits for it before it joins
            // its playlist's queue, so no queue holds work blocked on the
            // reset; a write under a reservation held here (a Stalker repair
            // or Edit) joins at once, as the reset waits for that reservation.
            if (this.resets > 0 && !holdsPlaylistAuthority(playlistId)) {
                return this.deletingAll.then(() =>
                    firstValueFrom(
                        this.serializePlaylistWrite(playlistId, operation)
                    )
                );
            }
            const previous = Promise.resolve(
                this.playlistWriteQueues.get(playlistId)
            );
            const next = previous.then(() => retryOnConflict(operation));
            const tail = next.then(
                () => undefined,
                () => undefined
            );
            this.playlistWriteQueues.set(playlistId, tail);
            void tail.then(() => {
                if (this.playlistWriteQueues.get(playlistId) === tail) {
                    this.playlistWriteQueues.delete(playlistId);
                }
            });
            return next;
        });
    }

    /**
     * The playlist for a settings, favorites or history change, and how to
     * save it. On the desktop an M3U playlist comes without its channels
     * (`playlist.items`) and only its other fields are written back, so a
     * large playlist never crosses IPC for such a change. `save` must be
     * the only way a playlist read here is persisted.
     */
    private async openForMetaWrite(
        id: string,
        eligible = true
    ): Promise<{
        playlist: Playlist;
        save: (row: Playlist) => Promise<Playlist>;
    }> {
        const store =
            eligible && this.usesElectronStorage
                ? this.storageBackend.compactM3uDocumentStore()
                : null;
        const read = store?.dbGetM3uDocumentMeta;
        const write = store?.dbSaveM3uDocumentMeta;
        if (read && write) {
            await this.ensureElectronPlaylistMigrations();
            const fields = await read(id);
            if (fields) {
                const playlist = await this.prepareHistory(
                    this.createSqliteFallbackPlaylist(fields)
                );
                return {
                    playlist,
                    save: (row) => this.saveDocumentMeta(row, write),
                };
            }
        }
        return {
            playlist: await firstValueFrom(this.getPlaylistById(id)),
            save: (row) => this.persistPlaylistMutation(row),
        };
    }

    private async saveDocumentMeta(
        row: Playlist,
        write: NonNullable<PlaylistDocumentStore['dbSaveM3uDocumentMeta']>
    ): Promise<Playlist> {
        this.startupMetas = null;
        if (!(await write(row))) {
            // No longer covered (its document moved back into the row):
            // the whole-document write needs the channels.
            const stored = await firstValueFrom(this.getPlaylistById(row._id));
            if (!stored) throw new Error('Playlist not found');
            return this.persistPlaylistMutation({
                ...row,
                playlist: stored.playlist,
            });
        }
        this.healthEvidence?.connections.next({ id: row._id, playlist: row });
        return row;
    }

    private persistPlaylistMutation(
        nextPlaylist: Playlist,
        operationId?: string
    ) {
        const document = nextPlaylist?.playlist as
            { items?: unknown } | undefined;
        if (document && !Array.isArray(document.items)) {
            // A playlist from `openForMetaWrite` reached a whole-document
            // write: storing it would delete the playlist's channels.
            throw new Error('Playlist document has no channel list');
        }
        if (this.usesDocumentStore) {
            return firstValueFrom(
                this.upsertSqlitePlaylist(nextPlaylist, operationId)
            );
        }

        return firstValueFrom(
            this.dbService.update(DbStores.Playlists, nextPlaylist)
        );
    }

    private transformIndexedDbPlaylistMeta(
        playlistId: string,
        transform: (current: Playlist) => Playlist | null
    ): Promise<Playlist | null> {
        return new Promise((resolve, reject) => {
            let nextPlaylist: Playlist | null = null;
            this.dbService
                .openCursor<Playlist>({
                    storeName: DbStores.Playlists,
                    query: playlistId,
                    mode: DBMode.readwrite,
                })
                .subscribe({
                    next: (cursor) => {
                        try {
                            nextPlaylist = transform(cursor.value);
                            if (nextPlaylist !== null) {
                                cursor.update(nextPlaylist);
                            }
                        } catch (error) {
                            cursor.request.transaction?.abort();
                            reject(error);
                        }
                    },
                    error: reject,
                    complete: () => resolve(nextPlaylist),
                });
        });
    }

    private async projectPlaylist(row: Playlist, requireScope: () => void) {
        requireScope();
        const favorites = await this.favoriteSync.project(row);
        requireScope();
        return this.historySync.project(favorites);
    }

    private projectFavoriteMetas(rows: Playlist[], requireScope: () => void) {
        return Promise.all(
            rows.map(async (row) => {
                const projected = await this.projectPlaylist(row, requireScope);
                return projected.recentlyViewed?.length
                    ? this.prepareHistory(projected)
                    : projected;
            })
        );
    }

    private async prepareHistory(playlist: Playlist): Promise<Playlist> {
        if (playlist && (!playlist.serverUrl || playlist.macAddress))
            await import('./playlist-history');
        return playlist;
    }

    getAllPlaylists() {
        const requireScope = capturePersonalScopeGuard();
        return this.getPlaylistMetas().pipe(
            switchMap((rows) => this.projectFavoriteMetas(rows, requireScope)),
            tap(requireScope)
        );
    }

    private getPlaylistMetas() {
        if (this.usesDocumentStore) {
            const shared = this.startupMetas;
            // A joining caller gets its own copy of the shared result.
            if (shared)
                return from(shared.then((rows) => structuredClone(rows)));
            const read = firstValueFrom(
                this.runOnSqlite(async () => {
                    const store = this.documentStore;
                    const playlists = store
                        ? await (store.dbGetAppPlaylistMetas?.() ??
                              store.dbGetAppPlaylists())
                        : [];
                    return (playlists as Playlist[]).map((playlist) =>
                        this.toPlaylistMeta(playlist)
                    );
                })
            );
            if (shared === undefined) {
                this.startupMetas = read;
                const end = () => (this.startupMetas = null);
                read.then(end, end);
            }
            return from(read);
        }

        return this.runOnIndexedDb(() =>
            firstValueFrom(this.dbService.getAll<Playlist>(DbStores.Playlists))
        ).pipe(
            map((data) => data.map((playlist) => this.toPlaylistMeta(playlist)))
        );
    }

    addPlaylist(playlist: Playlist) {
        return this.serializePlaylistWrite(playlist._id, () =>
            runWithPlaylistAuthorityMutation([playlist._id], async () => {
                if (this.usesDocumentStore) {
                    return firstValueFrom(this.upsertSqlitePlaylist(playlist));
                }

                await firstValueFrom(
                    this.dbService.add(DbStores.Playlists, playlist)
                );
                return playlist;
            })
        );
    }

    /** Restore the complete archive document, including explicitly empty user state.
     * IndexedDB add() rejects an existing id; put() replaces it atomically.
     */
    restorePlaylist(playlist: Playlist) {
        return this.serializePlaylistWrite(playlist._id, () =>
            runWithPlaylistAuthorityMutation([playlist._id], () =>
                this.persistPlaylistMutation(playlist)
            )
        );
    }

    getPlaylist(id: string) {
        if (id === 'global-favorites') {
            return this.getPlaylistWithGlobalFavorites();
        }
        return this.getProjectedPlaylist(id);
    }

    getProjectedPlaylist(id: string): Observable<Playlist> {
        // Refresh publishes its store action before its asynchronous write
        // finishes. A route opened in that interval must not replace the new
        // channels with the previous persisted snapshot. Join the same queue;
        // mutation-internal reads keep using getPlaylistById to avoid re-entry.
        const requireScope = capturePersonalScopeGuard();
        return this.serializePlaylistWrite(id, async () => {
            const playlist = await firstValueFrom(this.getPlaylistById(id));
            return this.projectPlaylist(playlist, requireScope);
        }).pipe(tap(requireScope));
    }

    deletePlaylist(
        playlistId: string,
        options?: DbOperationOptions
    ): Observable<{ success: boolean; cleanupWarnings?: number }> {
        // Deletion goes through the SAME per-playlist queue as every write:
        // a queued mutation (e.g. the Stalker portal repair's conditional
        // transform) landing after an unserialized delete would upsert the
        // row back and resurrect the playlist.
        const delete$: Observable<unknown> = this.serializePlaylistWrite(
            playlistId,
            () =>
                runWithPlaylistAuthorityMutation([playlistId], async () => {
                    if (this.usesDocumentStore) {
                        await this.ensureElectronPlaylistMigrations();
                        const store = this.documentStore;
                        if (store) {
                            this.startupMetas = null;
                            if (options && this.usesElectronStorage) {
                                const deleted =
                                    await this.databaseService.deletePlaylist(
                                        playlistId,
                                        options
                                    );
                                if (!deleted)
                                    throw new Error(
                                        'Playlist deletion did not complete'
                                    );
                            } else await store.dbDeletePlaylist(playlistId);
                        }
                        return undefined;
                    }

                    return firstValueFrom(
                        this.dbService.delete(DbStores.Playlists, playlistId)
                    );
                })
        );

        return delete$.pipe(
            tap(() =>
                this.healthEvidence?.connections.next({ id: playlistId })
            ),
            switchMap(() => from(this.runPlaylistDeleteCleanups(playlistId))),
            map((cleanupWarnings) =>
                cleanupWarnings
                    ? { success: true, cleanupWarnings }
                    : { success: true }
            )
        );
    }

    private async runPlaylistDeleteCleanups(
        playlistId: string
    ): Promise<number> {
        // Server-mode pruning owns revision-guarded cleanup, including retries.
        if (this.storageBackend.kind() === 'server') {
            return 0;
        }

        const failures = (
            await Promise.all(
                this.playlistDeleteCleanups.map(async (cleanup) => {
                    try {
                        await cleanup(playlistId);
                        return null;
                    } catch (error) {
                        return error;
                    }
                })
            )
        ).filter((error) => error !== null);

        for (const failure of failures) {
            logger.warn(
                'Playlist cleanup failed after playlist deletion:',
                failure
            );
        }
        return failures.length;
    }

    private async mergeRefreshedPlaylist(
        currentPlaylist: Playlist | undefined,
        updatedPlaylist: Playlist,
        playlistId: string
    ): Promise<Playlist> {
        const { mergeRefreshedPlaylist } =
            await import('./playlist-refresh-merge');
        return mergeRefreshedPlaylist(
            currentPlaylist,
            updatedPlaylist,
            playlistId
        );
    }

    /**
     * After the refresh is saved and its write queue slot is released: the
     * receiver may wait on a write to the same playlist, so reporting inside
     * the slot could deadlock. A failure here never fails the refresh.
     */
    private async reportFavoriteMoves(merged: Playlist): Promise<void> {
        const { refreshedFavoriteMoves } =
            await import('./playlist-refresh-merge');
        const moves = refreshedFavoriteMoves(merged);
        if (!moves.length) return;
        await this.favoriteAddressMoves(merged._id, moves).catch(
            () => undefined
        );
    }

    updatePlaylist(
        playlistId: string,
        updatedPlaylist: Playlist,
        operationId?: string
    ) {
        return this.serializePlaylistWrite(playlistId, async () => {
            if (!this.usesDocumentStore) {
                await this.ensureIndexedDbPlaylistMigrations();
                const { persistIndexedDbPlaylistRefresh } =
                    await import('./playlist-refresh-merge');
                const saved = await persistIndexedDbPlaylistRefresh(
                    playlistId,
                    updatedPlaylist
                );
                return { saved, merged: saved };
            }

            const currentPlaylist = await firstValueFrom(
                this.getPlaylistById(playlistId, operationId)
            );
            if (!currentPlaylist) throw new Error('Playlist no longer exists');
            const mergedPlaylist = await this.mergeRefreshedPlaylist(
                currentPlaylist,
                updatedPlaylist,
                playlistId
            );

            const saved = (await this.persistPlaylistMutation(
                mergedPlaylist,
                operationId
            )) as Playlist;
            return { saved, merged: mergedPlaylist };
        }).pipe(
            concatMap(async ({ saved, merged }) => {
                await this.reportFavoriteMoves(merged);
                return saved;
            })
        );
    }

    getPlaylistById(id: string, operationId?: string) {
        if (this.usesDocumentStore) {
            return this.runOnSqlite(async () => {
                const store = this.documentStore;
                let playlist: Playlist | null = null;
                if (store) {
                    playlist =
                        operationId === undefined
                            ? await store.dbGetAppPlaylist(id)
                            : await store.dbGetAppPlaylist(id, operationId);
                }
                return this.prepareHistory(
                    playlist
                        ? this.createSqliteFallbackPlaylist(
                              playlist as Playlist
                          )
                        : (undefined as unknown as Playlist)
                );
            });
        }

        return this.runOnIndexedDb(() =>
            firstValueFrom(
                this.dbService.getByID<Playlist>(DbStores.Playlists, id)
            )
        ).pipe(switchMap((playlist) => this.prepareHistory(playlist)));
    }

    updatePlaylistMeta(updatedPlaylist: PlaylistMetaUpdate) {
        return this.updatePlaylistMetaInQueue(updatedPlaylist);
    }

    completeXtreamStartupRefresh(
        playlist: PlaylistMeta,
        updateDate = Date.now()
    ) {
        return this.serializePlaylistWrite(playlist._id, async () => {
            const { completeXtreamStartupRefresh } =
                await import('./xtream-catalog-commit.service');
            const completed = await completeXtreamStartupRefresh(
                playlist,
                updateDate
            );
            return completed ? updateDate : false;
        });
    }

    /** Applies a meta update only while the storage-current row still matches. */
    updatePlaylistMetaIfCurrent(
        updatedPlaylist: Pick<PlaylistMetaUpdate, '_id'> &
            Partial<PlaylistMetaUpdate>,
        isCurrent: (playlist: Playlist) => boolean
    ) {
        return this.updatePlaylistMetaInQueue(updatedPlaylist, isCurrent);
    }

    private updatePlaylistMetaInQueue(
        updatedPlaylist: PlaylistMetaUpdate
    ): Observable<Playlist>;
    private updatePlaylistMetaInQueue(
        updatedPlaylist: Pick<PlaylistMetaUpdate, '_id'> &
            Partial<PlaylistMetaUpdate>,
        isCurrent: (playlist: Playlist) => boolean
    ): Observable<Playlist | null>;
    private updatePlaylistMetaInQueue(
        updatedPlaylist: Pick<PlaylistMetaUpdate, '_id'> &
            Partial<PlaylistMetaUpdate>,
        isCurrent?: (playlist: Playlist) => boolean
    ): Observable<Playlist | null> {
        return this.serializePlaylistWrite(updatedPlaylist._id, async () => {
            if (isCurrent && !this.usesDocumentStore) {
                await this.ensureIndexedDbPlaylistMigrations();
                return this.transformIndexedDbPlaylistMeta(
                    updatedPlaylist._id,
                    (current) =>
                        isCurrent(current)
                            ? this.mergePlaylistMeta(current, updatedPlaylist)
                            : null
                );
            }

            const { playlist, save } = await this.openForMetaWrite(
                updatedPlaylist._id
            );
            if (isCurrent && !isCurrent(playlist)) {
                return null;
            }
            return save(this.mergePlaylistMeta(playlist, updatedPlaylist));
        });
    }

    private mergePlaylistMeta(
        playlist: Playlist,
        updatedPlaylist: Partial<PlaylistMetaUpdate>
    ): Playlist {
        const epgSourceState = resolvePlaylistEpgSourceState({
            autoImportEpg: playlist.autoImportEpg,
            detectedEpgUrls:
                updatedPlaylist.detectedEpgUrls ?? playlist.detectedEpgUrls,
            enabledEpgUrls: updatedPlaylist.epgUrls ?? playlist.epgUrls,
            manualEpgUrls:
                updatedPlaylist.manualEpgUrls ?? playlist.manualEpgUrls,
            disabledEpgUrls:
                updatedPlaylist.disabledEpgUrls ?? playlist.disabledEpgUrls,
        });
        return {
            ...playlist,
            ...(updatedPlaylist.sourceSyncBase
                ? { sourceSyncBase: updatedPlaylist.sourceSyncBase }
                : {}),
            ...(updatedPlaylist.sourceSyncRevision
                ? { sourceSyncRevision: updatedPlaylist.sourceSyncRevision }
                : {}),
            ...(updatedPlaylist.title != null
                ? { title: updatedPlaylist.title }
                : {}),
            ...(updatedPlaylist.autoRefresh != null
                ? { autoRefresh: updatedPlaylist.autoRefresh }
                : {}),
            ...(updatedPlaylist.url != null
                ? { url: updatedPlaylist.url }
                : {}),
            ...(updatedPlaylist.filePath != null
                ? { filePath: updatedPlaylist.filePath }
                : {}),
            ...(updatedPlaylist.userAgent != null
                ? { userAgent: updatedPlaylist.userAgent }
                : {}),
            ...(updatedPlaylist.referrer !== undefined
                ? { referrer: updatedPlaylist.referrer }
                : {}),
            ...(updatedPlaylist.origin !== undefined
                ? { origin: updatedPlaylist.origin }
                : {}),
            ...(updatedPlaylist.serverUrl != null
                ? { serverUrl: updatedPlaylist.serverUrl }
                : {}),
            ...(updatedPlaylist.xtreamContentTypes !== undefined
                ? { xtreamContentTypes: updatedPlaylist.xtreamContentTypes }
                : {}),
            ...(updatedPlaylist.portalUrl != null
                ? { portalUrl: updatedPlaylist.portalUrl }
                : {}),
            // A learned panel clock belongs to the panel it was learned
            // from: an update that points the source at another server
            // drops it until the next account-info check, unless the
            // update itself supplies one (issue #1562).
            ...(updatedPlaylist.serverTimezone != null
                ? { serverTimezone: updatedPlaylist.serverTimezone }
                : updatedPlaylist.serverUrl != null &&
                    updatedPlaylist.serverUrl !== playlist.serverUrl
                  ? { serverTimezone: undefined }
                  : {}),
            ...(updatedPlaylist.isFullStalkerPortal !== undefined
                ? {
                      isFullStalkerPortal: updatedPlaylist.isFullStalkerPortal,
                  }
                : {}),
            ...(updatedPlaylist.macAddress != null
                ? { macAddress: updatedPlaylist.macAddress }
                : {}),
            ...(updatedPlaylist.username != null
                ? { username: updatedPlaylist.username }
                : {}),
            ...(updatedPlaylist.password != null
                ? { password: updatedPlaylist.password }
                : {}),
            ...(updatedPlaylist.favorites != null
                ? { favorites: updatedPlaylist.favorites }
                : {}),
            ...(updatedPlaylist.recentlyViewed != null
                ? { recentlyViewed: updatedPlaylist.recentlyViewed }
                : {}),
            ...(updatedPlaylist.hiddenGroupTitles != null
                ? {
                      hiddenGroupTitles: updatedPlaylist.hiddenGroupTitles,
                  }
                : {}),
            ...(updatedPlaylist.detectedEpgUrls !== undefined
                ? { detectedEpgUrls: epgSourceState.detectedEpgUrls }
                : {}),
            ...(updatedPlaylist.manualEpgUrls !== undefined
                ? { manualEpgUrls: epgSourceState.manualEpgUrls }
                : {}),
            ...(updatedPlaylist.disabledEpgUrls !== undefined
                ? { disabledEpgUrls: epgSourceState.disabledEpgUrls }
                : {}),
            ...(updatedPlaylist.epgUrls !== undefined ||
            updatedPlaylist.detectedEpgUrls !== undefined ||
            updatedPlaylist.manualEpgUrls !== undefined ||
            updatedPlaylist.disabledEpgUrls !== undefined
                ? { epgUrls: epgSourceState.epgUrls }
                : {}),
            ...(updatedPlaylist.updateDate !== undefined
                ? { updateDate: updatedPlaylist.updateDate }
                : {}),
            ...(updatedPlaylist.stalkerSerialNumber !== undefined
                ? {
                      stalkerSerialNumber: updatedPlaylist.stalkerSerialNumber,
                  }
                : {}),
            ...(updatedPlaylist.stalkerDeviceId1 !== undefined
                ? { stalkerDeviceId1: updatedPlaylist.stalkerDeviceId1 }
                : {}),
            ...(updatedPlaylist.stalkerDeviceId2 !== undefined
                ? { stalkerDeviceId2: updatedPlaylist.stalkerDeviceId2 }
                : {}),
            ...(updatedPlaylist.stalkerSignature1 !== undefined
                ? {
                      stalkerSignature1: updatedPlaylist.stalkerSignature1,
                  }
                : {}),
            ...(updatedPlaylist.stalkerSignature2 !== undefined
                ? {
                      stalkerSignature2: updatedPlaylist.stalkerSignature2,
                  }
                : {}),
            ...(updatedPlaylist.stalkerSessionPatch !== undefined
                ? {
                      stalkerToken:
                          updatedPlaylist.stalkerSessionPatch?.stalkerToken,
                      stalkerSessionIdentity:
                          updatedPlaylist.stalkerSessionPatch
                              ?.stalkerSessionIdentity,
                      stalkerWatchdogTimeout:
                          updatedPlaylist.stalkerSessionPatch
                              ?.stalkerWatchdogTimeout,
                      stalkerTimeslot:
                          updatedPlaylist.stalkerSessionPatch?.stalkerTimeslot,
                      stalkerAccountInfo:
                          updatedPlaylist.stalkerSessionPatch
                              ?.stalkerAccountInfo,
                  }
                : {}),
        };
    }

    /**
     * Persists a freshly negotiated Stalker session on the playlist so the
     * next app start can re-present the token (the portal handshake is
     * idempotent) and keep the portal's own watchdog cadence — reusing a
     * token skips the `get_profile` that carries the cadence, so it has to
     * survive with the token. The write is conditional on the row still
     * carrying the connection that negotiated the session. No-ops when the
     * playlist row does not exist yet: the import flow saves both with the
     * playlist itself.
     */
    updateStalkerSession(
        playlistId: string,
        session: {
            stalkerToken: string;
            stalkerSessionIdentity?: string;
            stalkerWatchdogTimeout?: number;
            stalkerTimeslot?: number;
        }
    ) {
        return this.transformPlaylistMeta(playlistId, (playlist) => {
            // The session belongs to one exact full-portal configuration.
            // If sync, Edit or repair moved the row while authentication was
            // on the wire, this older result must not replace the newer one.
            if (
                !session.stalkerSessionIdentity ||
                !isFullStalkerPortalPlaylist(playlist) ||
                stalkerSessionFingerprint(playlist) !==
                    session.stalkerSessionIdentity
            ) {
                return null;
            }

            // The cadence is written unconditionally, including as
            // `undefined`: a portal that stops advertising one must not leave
            // a stale value behind for the next restart to re-apply, since
            // reusing the token skips the profile that would correct it.
            return {
                ...playlist,
                stalkerToken: session.stalkerToken,
                stalkerSessionIdentity: session.stalkerSessionIdentity,
                stalkerWatchdogTimeout: session.stalkerWatchdogTimeout,
                stalkerTimeslot: session.stalkerTimeslot,
            };
        });
    }

    private favoriteMutation(
        id: string,
        transform: (
            current: NonNullable<Playlist['favorites']>
        ) => NonNullable<Playlist['favorites']>,
        requireScope = capturePersonalScopeGuard()
    ): Observable<Playlist> {
        return this.serializePlaylistWrite(id, async () => {
            // A synced projection resolves favorites against the channels.
            const { playlist, save } = await this.openForMetaWrite(
                id,
                !this.favoriteSync.active()
            );
            requireScope();
            const result = await mutateFavoritePlaylist(
                playlist,
                transform,
                this.favoriteSync,
                (row) => {
                    requireScope();
                    return save(row);
                }
            );
            requireScope();
            return result;
        });
    }

    /** Compact standalone/native intent; all other authorities keep their projection/outbox path. */
    mutateM3uFavorites(
        id: string,
        mutation: M3uFavoriteMutation
    ): Observable<M3uFavoriteState> {
        if (!id) throw new Error('Playlist ID is required');
        const requireScope = capturePersonalScopeGuard();
        return this.serializePlaylistWrite(id, async () => {
            requireScope();
            const eligible = () =>
                activePersonalScope() === 'shared' &&
                !this.favoriteSync.active();
            if (eligible() && this.storageBackend.compactM3uFavoritesStore()) {
                await this.ensureElectronPlaylistMigrations();
                requireScope();
                const store = eligible()
                    ? this.storageBackend.compactM3uFavoritesStore()
                    : null;
                if (store?.dbMutateM3uFavorites) {
                    const result = await store.dbMutateM3uFavorites(
                        id,
                        mutation
                    );
                    requireScope();
                    return result;
                }
            }
            const playlist = await firstValueFrom(this.getPlaylistById(id));
            requireScope();
            const result = await mutateFavoritePlaylist(
                playlist,
                (current) => applyM3uFavoriteMutation(current, mutation),
                this.favoriteSync,
                (row) => {
                    requireScope();
                    return this.persistPlaylistMutation(row);
                }
            );
            requireScope();
            return { _id: result._id, favorites: result.favorites };
        });
    }

    /** Explicit membership actions; the optional bridge persists projection and intent atomically. */
    transformPlaylistFavorites(
        playlistId: string,
        transform: (
            current: NonNullable<Playlist['favorites']>
        ) => NonNullable<Playlist['favorites']>
    ): Observable<Playlist> {
        if (!playlistId) throw new Error('Playlist ID is required');
        return this.favoriteMutation(playlistId, transform);
    }

    /**
     * Applies an atomic, conditional meta mutation. Electron uses the
     * per-playlist write queue; IndexedDB additionally performs the read,
     * predicate, and cursor update in one readwrite transaction so another
     * browser context cannot interleave a replacement. The transform may
     * return null to abort without writing.
     */
    transformPlaylistMeta(
        playlistId: string,
        transform: (current: Playlist) => Playlist | null
    ): Observable<Playlist | null> {
        if (!playlistId) {
            throw new Error('Playlist ID is required');
        }

        return this.serializePlaylistWrite(playlistId, async () => {
            if (!this.usesDocumentStore) {
                await this.ensureIndexedDbPlaylistMigrations();
                return this.transformIndexedDbPlaylistMeta(
                    playlistId,
                    transform
                );
            }

            const playlist = await firstValueFrom(
                this.getPlaylistById(playlistId)
            );
            if (!playlist) {
                return null;
            }

            const nextPlaylist = transform(playlist);
            if (nextPlaylist === null) {
                return null;
            }

            await this.persistPlaylistMutation(nextPlaylist);
            return nextPlaylist;
        });
    }

    /** Edits the state the source has at write time, not the caller's copy. */
    updateChannelVisibility(
        playlistId: string,
        edit: (current: ChannelVisibilityState) => ChannelVisibilityState
    ): Observable<ChannelVisibilityState> {
        const apply = (playlist: Playlist) => ({
            ...playlist,
            channelVisibility: edit(
                playlist.channelVisibility ?? emptyChannelVisibility()
            ),
        });
        return this.serializePlaylistWrite(playlistId, async () => {
            if (this.usesDocumentStore) {
                const { playlist, save } =
                    await this.openForMetaWrite(playlistId);
                if (!playlist) throw new Error('Playlist no longer exists');
                const next = apply(playlist);
                await save(next);
                return next.channelVisibility;
            }
            await this.ensureIndexedDbPlaylistMigrations();
            const saved = await this.transformIndexedDbPlaylistMeta(
                playlistId,
                apply
            );
            if (!saved?.channelVisibility)
                throw new Error('Playlist no longer exists');
            return saved.channelVisibility;
        });
    }

    updateStalkerCategoryVisibility(
        playlistId: string,
        changes: StalkerCategoryVisibilityChanges
    ): Observable<Playlist> {
        const edit = (current: Playlist): Playlist => {
            if (!current?.macAddress)
                throw new Error('Stalker playlist no longer exists');
            return {
                ...current,
                hiddenStalkerCategories: applyStalkerCategoryVisibility(
                    current.hiddenStalkerCategories,
                    changes
                ),
            };
        };
        return this.serializePlaylistWrite(playlistId, async () => {
            if (!this.usesDocumentStore) {
                await this.ensureIndexedDbPlaylistMigrations();
                const saved = await this.transformIndexedDbPlaylistMeta(
                    playlistId,
                    edit
                );
                if (!saved)
                    throw new Error('Stalker playlist no longer exists');
                return saved;
            }
            const playlist = edit(
                await firstValueFrom(this.getPlaylistById(playlistId))
            );
            this.startupMetas = null;
            const saved =
                await this.documentStore?.dbUpsertAppPlaylist(playlist);
            if (!saved?.success)
                throw new Error('Stalker category visibility write failed');
            return saved.playlist ?? playlist;
        });
    }

    updateManyPlaylists(playlists: Playlist[]) {
        if (playlists.length === 0) {
            return of([]);
        }

        // Auto-refresh payloads are snapshots taken before the refresh ran,
        // so each row goes through the same per-playlist queue and canonical
        // refresh merge as the single-playlist update flow: a batch write
        // cannot clobber a concurrent collection or metadata mutation.
        return combineLatest(
            playlists.map((playlist) =>
                this.serializePlaylistWrite(playlist._id, async () => {
                    const current = await firstValueFrom(
                        this.getPlaylistById(playlist._id)
                    );
                    if (!current) return null;
                    // The merge takes autoRefresh from the current row first,
                    // so disabling auto-refresh while a refresh is in flight
                    // is not reverted by the completing batch write.
                    const nextPlaylist = await this.mergeRefreshedPlaylist(
                        current,
                        playlist,
                        playlist._id
                    );

                    const saved =
                        await this.persistPlaylistMutation(nextPlaylist);
                    return {
                        merged: nextPlaylist,
                        saved: (this.usesDocumentStore
                            ? saved
                            : nextPlaylist) as Playlist,
                    };
                }).pipe(
                    concatMap(async (row) => {
                        if (!row) return null;
                        await this.reportFavoriteMoves(row.merged);
                        return row.saved;
                    })
                )
            )
        ).pipe(
            map((rows) => rows.filter((row): row is Playlist => row !== null))
        );
    }

    getM3uFavoriteChannels(
        playlistId: string
    ): Observable<M3uFavoriteChannel[] | null> {
        if (this.favoriteSync.active()) return of(null);
        const store = this.documentStore;
        const getFavoriteChannels = store?.dbGetAppPlaylistFavoriteChannels;
        if (
            !store ||
            !this.usesElectronStorage ||
            typeof getFavoriteChannels !== 'function'
        ) {
            return of(null);
        }

        return from(
            (async () => {
                // A favorite toggled just before this read may still be queued;
                // the queue tail never rejects.
                await this.playlistWriteQueues.get(playlistId);
                const alreadyMigrated = await store.dbGetAppState(
                    SQLITE_PLAYLIST_MIGRATION_FLAG
                );
                if (alreadyMigrated !== '1') {
                    return null;
                }

                return getFavoriteChannels(playlistId);
            })()
        );
    }

    /** Never save the result: it lacks the other channels. `null`: read the playlist. */
    getM3uFavoritesDocument(
        playlistId: string
    ): Observable<M3uFavoritesDocument | null> {
        const read = this.usesElectronStorage
            ? this.documentStore?.dbGetM3uFavoritesDocument
            : undefined;
        return read ? this.runOnSqlite(() => read(playlistId)) : of(null);
    }

    preparePortalFavoriteActions() {
        return import('./playlist-favorites');
    }

    getPortalFavorites(portalId: string) {
        if (!portalId) {
            throw new Error('Portal ID is required');
        }

        return this.getPlaylistById(portalId).pipe(
            switchMap(async (playlist) => {
                const { sortedPortalFavorites } =
                    await this.preparePortalFavoriteActions();
                return sortedPortalFavorites(
                    await this.favoriteSync.project(playlist)
                );
            })
        );
    }

    addPortalFavorite(portalId: string, item: PortalFavoriteItem) {
        return this.favoriteMutation(portalId, (current) => [...current, item]);
    }

    removeFromPortalFavorites(
        portalId: string,
        favoriteId: number | string,
        context?: StalkerPortalItem
    ) {
        // Read before the import: a switch while it loads must not move the removal.
        const requireScope = capturePersonalScopeGuard();
        return from(this.preparePortalFavoriteActions()).pipe(
            switchMap(({ removePortalFavorite }) =>
                this.favoriteMutation(
                    portalId,
                    (current) =>
                        removePortalFavorite(current, favoriteId, context),
                    requireScope
                )
            )
        );
    }

    updatePlaylistPositions(
        positionUpdates: {
            id: string;
            changes: { position: number };
        }[]
    ) {
        if (positionUpdates.length === 0) {
            return of([]);
        }

        return combineLatest(
            positionUpdates.map((item) =>
                this.serializePlaylistWrite(item.id, async () => {
                    const { playlist, save } = await this.openForMetaWrite(
                        item.id
                    );
                    return playlist
                        ? save({ ...playlist, position: item.changes.position })
                        : null;
                })
            )
        );
    }

    async handlePlaylistParsing(
        uploadType: 'FILE' | 'URL' | 'TEXT',
        playlist: string,
        title: string,
        path?: string
    ) {
        try {
            // Dynamic import keeps the parser out of the eager bundle;
            // parse() only runs on user-triggered imports.
            const parserModule = await import('iptv-playlist-parser');
            const parse = resolvePlaylistParser(parserModule);
            const parsedPlaylist = parse(playlist);
            return createPlaylistObject(
                title,
                parsedPlaylist,
                path,
                uploadType
            );
        } catch (error) {
            this.notifications.error('HOME.PARSING_ERROR');
            throw new Error(`Parsing failed, not a valid playlist: ${error}`, {
                cause: error,
            });
        }
    }

    getPlaylistWithGlobalFavorites() {
        const requireScope = capturePersonalScopeGuard();
        return this.getAllData().pipe(
            switchMap(async (rows) => {
                const { globalFavoritePlaylist } =
                    await import('./playlist-favorites');
                return globalFavoritePlaylist(
                    await this.projectFavoriteMetas(rows, requireScope)
                );
            }),
            tap(requireScope)
        );
    }

    addManyPlaylists(
        playlists: Playlist[]
    ): Observable<AddManyPlaylistsResult> {
        return defer(() =>
            runWithPlaylistAuthorityMutation(
                playlists.map((playlist) => playlist._id),
                async () => {
                    if (this.usesDocumentStore) {
                        return firstValueFrom(
                            this.upsertManySqlitePlaylists(playlists)
                        );
                    }

                    return firstValueFrom(
                        this.dbService.bulkAdd(
                            DbStores.Playlists,
                            playlists as unknown as Playlist[]
                        )
                    );
                }
            )
        );
    }

    getPlaylistsForAutoUpdate() {
        return this.getAllPlaylists().pipe(
            map((playlists: Playlist[]) => {
                return playlists
                    .filter((item) => item.autoRefresh)
                    .map((playlist) => this.toAutoUpdatePlaylistMeta(playlist));
            })
        );
    }

    getRawPlaylistById(id: string) {
        return this.getPlaylistById(id).pipe(
            map((playlist) => {
                return (
                    `${playlist.playlist?.header?.raw ?? ''}` +
                    '\n' +
                    (playlist.playlist?.items ?? [])
                        .map((item: PlaylistRawItem) => item.raw)
                        .join('\n')
                );
            })
        );
    }

    getAllData() {
        if (this.usesDocumentStore) {
            return this.runOnSqlite(async () => {
                const store = this.documentStore;
                return store
                    ? ((await store.dbGetAppPlaylists()) as Playlist[])
                    : [];
            });
        }

        return this.runOnIndexedDb(() =>
            firstValueFrom(this.dbService.getAll<Playlist>(DbStores.Playlists))
        );
    }

    removeAll(): Observable<void> {
        // Writes queued so far land first, outside the reset (some take the
        // shared side of its lock); new ones wait for the delete before they
        // queue, except those under a reservation held here.
        return defer(() => {
            const pending = [...this.playlistWriteQueues.values()];
            this.resets += 1;
            const run = Promise.all(pending)
                .then(() =>
                    runWithPlaylistAuthorityReset(() => this.deleteAllRows())
                )
                .finally(() => (this.resets -= 1));
            this.deletingAll = run.then(
                () => undefined,
                () => undefined
            );
            return run;
        });
    }

    private async deleteAllRows(): Promise<void> {
        if (this.usesDocumentStore) {
            await this.ensureElectronPlaylistMigrations();
            const store = this.documentStore;
            if (store) {
                this.startupMetas = null;
                await store.dbDeleteAllPlaylists();
                if (this.usesElectronStorage) {
                    const { XtreamDeferredCatalogRestoreService } =
                        await import('./xtream-deferred-catalog-restore.service');
                    new XtreamDeferredCatalogRestoreService().clearAll();
                }
                this.healthEvidence?.connections.next({});
            }
            return;
        }
        await firstValueFrom(this.dbService.clear(DbStores.Playlists));
    }

    private historyMutation(playlistId: string, action: HistoryPlaylistAction) {
        const requireScope = capturePersonalScopeGuard();
        return this.serializePlaylistWrite(playlistId, async () => {
            const { mutatePlaylistHistory } =
                await import('./playlist-history');
            const { playlist, save } = await this.openForMetaWrite(
                playlistId,
                !this.historySync.active()
            );
            requireScope();
            const result = await mutatePlaylistHistory(
                playlist,
                action,
                this.historySync,
                (row) => {
                    requireScope();
                    return save(row);
                }
            );
            requireScope();
            return result;
        });
    }

    getPlaylistRecentlyViewed(playlistId: string) {
        if (!playlistId) {
            throw new Error('Playlist ID is required');
        }

        return this.getPlaylistById(playlistId).pipe(
            switchMap((playlist) => this.historySync.project(playlist)),
            switchMap(async (playlist) => {
                const { sortedPlaylistHistory } =
                    await import('./playlist-history');
                return sortedPlaylistHistory(playlist);
            })
        );
    }

    addPlaylistRecentlyViewed(
        playlistId: string,
        item: PlaylistRecentlyViewedItem
    ) {
        if (!playlistId) {
            throw new Error('Playlist ID is required');
        }

        return this.historyMutation(playlistId, { kind: 'touch', item });
    }

    removeFromPlaylistRecentlyViewed(
        playlistId: string,
        identity: PlaylistRecentIdentity
    ) {
        return this.removeFromPlaylistRecentlyViewedBatch(playlistId, [
            identity,
        ]);
    }

    removeFromPlaylistRecentlyViewedBatch(
        playlistId: string,
        identities: ReadonlyArray<PlaylistRecentIdentity>
    ) {
        if (!playlistId) {
            throw new Error('Playlist ID is required');
        }

        if (identities.length === 0) {
            return this.getPlaylistById(playlistId);
        }

        return this.historyMutation(playlistId, {
            kind: 'remove',
            identities: [...identities],
        });
    }

    clearPlaylistRecentlyViewed(playlistId: string) {
        if (!playlistId) {
            throw new Error('Playlist ID is required');
        }

        return this.historyMutation(playlistId, { kind: 'clear' });
    }

    getPortalRecentlyViewed(portalId: string) {
        return this.getPlaylistRecentlyViewed(portalId).pipe(
            map((items) =>
                items.filter(
                    (item): item is StalkerPortalItem =>
                        !isM3uRecentlyViewedItem(item)
                )
            )
        );
    }

    addPortalRecentlyViewed(
        portalId: string,
        item: StalkerPortalItem & { id: string | number; title: string }
    ) {
        return this.addPlaylistRecentlyViewed(portalId, item);
    }

    /**
     * Records a watched channel. Standalone Electron in the Default scope
     * writes the history column alone and answers with `_id` and
     * `recentlyViewed`; every other authority keeps the full
     * read/transform/persist or sync path. See "Compact native M3U history".
     */
    addM3uRecentlyViewed(
        playlistId: string,
        item: M3uRecentlyViewedItem
    ): Observable<M3uHistoryState> {
        if (!playlistId) throw new Error('Playlist ID is required');
        const requireScope = capturePersonalScopeGuard();
        const eligible = () =>
            activePersonalScope() === 'shared' && !this.historySync.active();
        if (!eligible() || !this.storageBackend.compactM3uHistoryStore()) {
            return this.addPlaylistRecentlyViewed(playlistId, item);
        }
        return this.serializePlaylistWrite(playlistId, async () => {
            requireScope();
            await this.ensureElectronPlaylistMigrations();
            requireScope();
            const store = eligible()
                ? this.storageBackend.compactM3uHistoryStore()
                : null;
            if (store?.dbTouchM3uHistory) {
                const result = await store.dbTouchM3uHistory(playlistId, item);
                requireScope();
                return result;
            }
            // The authority changed while this write waited in the queue.
            const { mutatePlaylistHistory } =
                await import('./playlist-history');
            const playlist = await firstValueFrom(
                this.getPlaylistById(playlistId)
            );
            requireScope();
            const result = await mutatePlaylistHistory(
                playlist,
                { kind: 'touch', item },
                this.historySync,
                (row) => {
                    requireScope();
                    return this.persistPlaylistMutation(row);
                }
            );
            requireScope();
            return result;
        });
    }

    removeFromPortalRecentlyViewed(
        portalId: string,
        id: PlaylistRecentIdentity
    ) {
        return this.removeFromPlaylistRecentlyViewed(portalId, id);
    }

    removeFromM3uRecentlyViewed(playlistId: string, channelUrl: string) {
        return this.removeFromPlaylistRecentlyViewed(playlistId, channelUrl);
    }

    clearPortalRecentlyViewed(portalId: string) {
        return this.clearPlaylistRecentlyViewed(portalId);
    }

    clearM3uRecentlyViewed(playlistId: string) {
        return this.clearPlaylistRecentlyViewed(playlistId);
    }
}

/**
 * A mutation the server refused as built on an older version (another device
 * wrote since) runs again: it reads the playlist afresh first.
 */
async function retryOnConflict<T>(operation: () => Promise<T>): Promise<T> {
    for (let attempt = 1; ; attempt += 1) {
        try {
            return await operation();
        } catch (error) {
            if (!(error instanceof PlaylistWriteConflict) || attempt >= 3) {
                throw error;
            }
        }
    }
}
