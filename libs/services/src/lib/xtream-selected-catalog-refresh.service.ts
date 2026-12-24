import { inject, Injectable, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import {
    PlaylistMeta,
    XtreamContentType,
    xtreamHistoryRecoveryKey,
} from '@iptvnator/shared/interfaces';
import { DatabaseService } from './database-electron.service';
import { ParentalLockLockStore } from './parental-lock';
import { PlaylistsService } from './playlists.service';
import { SourceActivityService } from './source-activity.service';
import {
    markImportUnfinished,
    matchesXtreamStartupSource,
    sameXtreamCatalogConnection,
    XtreamCatalogCommitService,
    XtreamCatalogConnectionChangedError,
    xtreamStartupRefreshCondition,
} from './xtream-catalog-commit.service';
import {
    XtreamPendingRestoreService,
    type XtreamPendingRestoreSnapshot,
} from './xtream-pending-restore.service';
import { XtreamDeferredCatalogRestoreService } from './xtream-deferred-catalog-restore.service';
import {
    beginReplacementHistoryRecovery,
    clearCatalogHistoryRecovery,
    completeCatalogHistoryRecovery,
    captureCatalogCacheRecoveryState,
} from './xtream-catalog-history-recovery';
import {
    XtreamCatalogFetchService,
    type FetchedXtreamCatalog,
} from './xtream-catalog-fetch.service';

export { XtreamCatalogEmptiedError } from './xtream-catalog-fetch.service';

const CACHE_CLEANUP_FAILED = 'Could not clear incomplete catalog cache.';
const INVALIDATION_STARTED = 'Catalog invalidation may have started.';
const STATUS_RESTORE_FAILED = 'Could not restore catalog status.';

export type XtreamStartupRefreshResult =
    false | { updateDate: number; recoveryFailed?: true };

const STARTUP_REFRESH_SUPERSEDED = Symbol('Xtream startup refresh superseded');

export interface XtreamSelectedCatalogProgress {
    playlistId: string;
    type: XtreamContentType | null;
    phase:
        | 'loading-categories'
        | 'loading-content'
        | 'preparing'
        | 'saving-categories'
        | 'saving-content'
        | 'restoring';
    current: number;
    total: number;
}

/** Replaces selected desktop Xtream catalogs and preserves their user state. */
@Injectable({ providedIn: 'root' })
export class XtreamSelectedCatalogRefreshService {
    private readonly fetcher = inject(XtreamCatalogFetchService);
    private readonly db = inject(DatabaseService);
    private readonly locks = inject(ParentalLockLockStore);
    private readonly pending = inject(XtreamPendingRestoreService);
    private readonly deferred = inject(XtreamDeferredCatalogRestoreService);
    private readonly activity = inject(SourceActivityService);
    private readonly commit = inject(XtreamCatalogCommitService);
    private readonly playlists = inject(PlaylistsService);
    private readonly progressState =
        signal<XtreamSelectedCatalogProgress | null>(null);
    readonly progress = this.progressState.asReadonly();

    async refresh(
        playlist: PlaylistMeta,
        types: XtreamContentType[],
        beforeReplace?: () => Promise<PlaylistMeta | void>
    ): Promise<void> {
        if (types.length) await this.replace(playlist, types, beforeReplace);
    }

    /**
     * Replaces saved catalogs with a new download. Nothing saved is touched
     * unless every type was fetched, and a type the source now returns empty
     * although a saved copy exists fails the whole refresh: panels answer an
     * expired or blocked account with an empty list.
     */
    async refreshSaved(
        playlist: PlaylistMeta,
        types: XtreamContentType[]
    ): Promise<void> {
        const isSaved = (type: XtreamContentType) =>
            this.db.hasXtreamContent(playlist._id, type);
        if (types.length)
            await this.replace(playlist, types, undefined, undefined, isSaved);
    }

    refreshLiveOnStartup(
        playlist: PlaylistMeta,
        catalog: FetchedXtreamCatalog,
        readRetainedCategoryIds?: () => Promise<[number, number][]>
    ): Promise<XtreamStartupRefreshResult> {
        return this.replace(playlist, ['live'], undefined, {
            catalog,
            readRetainedCategoryIds,
        });
    }

    private async replace(
        playlist: PlaylistMeta,
        types: XtreamContentType[],
        beforeReplace?: () => Promise<PlaylistMeta | void>,
        startup?: {
            catalog: FetchedXtreamCatalog;
            readRetainedCategoryIds?: () => Promise<[number, number][]>;
        },
        isSaved?: (type: XtreamContentType) => Promise<boolean>
    ): Promise<XtreamStartupRefreshResult> {
        const pendingRestore = this.pending.getOrThrow(playlist._id);
        if (startup && pendingRestore) return false;
        if (
            this.progressState() ||
            this.activity.isBusy(playlist._id) ||
            pendingRestore
        ) {
            throw new Error(
                'Finish or retry the current source import before changing the loaded catalogs.'
            );
        }
        const release = this.activity.begin([playlist._id]);
        const incomplete = new Set<XtreamContentType>();
        const replaced = new Set<XtreamContentType>();
        let snapshot: XtreamPendingRestoreSnapshot | null = null;
        let createdHistoryRecovery = false;
        let replacementStarted = false;
        let notifyFailedStartup = false;
        let acceptedConnectionChanged = false;
        let original: PlaylistMeta | null = null;
        let markersStaged = false;
        let metadataAccepted = false;
        let keepPreparedRecovery = false;
        let retainedCategoryIds: [number, number][] | undefined;
        let updateDate: number | false = false;
        const priorStatuses = new Map<XtreamContentType, string | null>();
        const publish = (
            type: XtreamContentType | null,
            phase: XtreamSelectedCatalogProgress['phase'],
            current = 0,
            total = 0
        ) =>
            this.progressState.set({
                playlistId: playlist._id,
                type,
                phase,
                current,
                total,
            });
        try {
            if (startup) {
                const current = await this.commit.readCurrent(playlist._id);
                if (!matchesXtreamStartupSource(playlist, current))
                    return false;
                retainedCategoryIds = await startup.readRetainedCategoryIds?.();
            }
            // Fetch before deleting any cache. A provider failure leaves the saved catalog intact.
            const catalogs = startup
                ? [startup.catalog]
                : await this.fetcher.all(playlist, types, publish, isSaved);
            publish(null, 'preparing');
            // Park user state BEFORE deletion so storage failure cannot erase history.
            const prepared = await captureCatalogCacheRecoveryState(
                this.db,
                this.deferred,
                playlist._id,
                types
            );
            const saved = prepared.state;
            snapshot = this.pending.set(playlist._id, saved);
            if (!snapshot) throw new Error('Could not retain source recovery.');
            createdHistoryRecovery = await beginReplacementHistoryRecovery(
                this.db,
                playlist._id,
                prepared.archivedHistory
            );
            if (beforeReplace)
                original = await this.commit.readCurrent(playlist._id);
            if (original) {
                // Acceptance may return a newer connection than either input.
                // Stage every attempted type before invoking that boundary.
                for (const type of types) {
                    const row = await this.db.readAppState(
                        `xtream-import-status:${playlist._id}:${type}`
                    );
                    if (!row) throw new Error('Could not read catalog status.');
                    priorStatuses.set(type, row.value);
                }
                markersStaged = true;
                for (const type of types)
                    await markImportUnfinished(this.db, playlist._id, type);
            }
            // Secure recovery before accepting metadata, but never replace a
            // catalog until the authoritative edit is accepted.
            const accepted = await beforeReplace?.();
            metadataAccepted = beforeReplace !== undefined;
            if (accepted && !sameXtreamCatalogConnection(playlist, accepted)) {
                acceptedConnectionChanged = true;
                throw new XtreamCatalogConnectionChangedError();
            }
            replacementStarted = true;
            if (markersStaged) types.forEach((type) => incomplete.add(type));
            if (startup) this.activity.invalidateLiveCatalogReads(playlist._id);
            const invalidated = await this.db.deleteXtreamPlaylistContent(
                playlist._id,
                {
                    contentTypes: types,
                    startupCondition: startup
                        ? xtreamStartupRefreshCondition(playlist)
                        : undefined,
                }
            );
            if (invalidated.skipped) {
                replacementStarted = false;
                throw STARTUP_REFRESH_SUPERSEDED;
            }
            if (!invalidated.success)
                throw new Error('Could not invalidate catalog cache.');
            // Unchanged connections acquire cleanup ownership after native
            // invalidation; accepted connection edits already own staged types.
            // Interrupted deletion keeps its idle status + pending recovery.
            for (const type of types) {
                incomplete.add(type);
                replaced.add(type);
            }
            for (const { type, categories, content } of catalogs) {
                // Deletion resets existing status keys to idle; re-arm before
                // any native batch can commit without renderer cleanup.
                await markImportUnfinished(this.db, playlist._id, type);
                const categoryType = type === 'movie' ? 'movies' : type;
                publish(type, 'saving-categories');
                const hiddenIds = saved.hiddenCategories
                    .filter(({ categoryType: kind }) => kind === categoryType)
                    .map(({ xtreamId }) => xtreamId);
                const saveCategories = (lockedIds: number[]) =>
                    this.db.saveXtreamCategories(
                        playlist._id,
                        categories,
                        categoryType,
                        hiddenIds,
                        lockedIds,
                        retainedCategoryIds
                    );
                await (startup
                    ? this.locks.withXtreamCategoryLocks(
                          playlist._id,
                          categoryType,
                          saveCategories
                      )
                    : saveCategories(
                          this.locks.lockedXtreamIds(playlist._id, categoryType)
                      ));
                publish(type, 'saving-content', 0, content.length);
                const count = await this.db.saveXtreamContent(
                    playlist._id,
                    content,
                    type,
                    undefined,
                    {
                        onEvent: (event) => {
                            if (event.current !== undefined)
                                publish(
                                    type,
                                    'saving-content',
                                    event.current,
                                    event.total ?? content.length
                                );
                        },
                    }
                );
                if (content.length > 0 && count === 0)
                    throw new Error('Saving the refreshed catalog failed.');
                if (startup) {
                    updateDate = await firstValueFrom(
                        this.playlists.completeXtreamStartupRefresh(playlist)
                    );
                    if (updateDate === false) throw STARTUP_REFRESH_SUPERSEDED;
                } else {
                    await this.commit.setState(
                        playlist,
                        `xtream-import-status:${playlist._id}:${type}`,
                        'completed'
                    );
                }
                incomplete.delete(type);
            }
            publish(null, 'restoring');
            const result = await this.pending.applyAndConsume(
                playlist._id,
                snapshot,
                async (state) => {
                    await this.db.restoreXtreamUserData(
                        playlist._id,
                        [],
                        state.recentlyViewed
                    );
                    await completeCatalogHistoryRecovery(
                        this.db,
                        this.deferred,
                        playlist._id,
                        prepared.snapshot,
                        types,
                        () =>
                            this.commit.setState(
                                playlist,
                                xtreamHistoryRecoveryKey(playlist._id),
                                ''
                            )
                    );
                }
            );
            if (result === 'consume-failed') throw new Error('Restore failed.');
            return updateDate === false ? false : { updateDate };
        } catch (error) {
            const cause = { cause: error };
            let rollbackSucceeded = false;
            if (
                markersStaged &&
                original &&
                (!metadataAccepted ||
                    (replacementStarted &&
                        !replaced.size &&
                        sameXtreamCatalogConnection(original, playlist)))
            ) {
                try {
                    await this.commit.assertCurrent(original);
                    if (metadataAccepted) {
                        // Native invalidation atomically resets every staged
                        // key to idle before deleting rows. Only importing on
                        // all keys proves the worker never passed that reset.
                        for (const type of types) {
                            const row = await this.db.readAppState(
                                `xtream-import-status:${playlist._id}:${type}`
                            );
                            if (row?.value !== 'importing')
                                throw new Error(INVALIDATION_STARTED, cause);
                        }
                    }
                    for (const [type, value] of priorStatuses) {
                        const key = `xtream-import-status:${playlist._id}:${type}`;
                        if (value === 'completed')
                            await this.commit.setState(original, key, value);
                        else if (!(await this.db.setAppState(key, value ?? '')))
                            throw new Error(STATUS_RESTORE_FAILED, cause);
                    }
                    rollbackSucceeded = true;
                    incomplete.clear();
                    replacementStarted = false;
                } catch {
                    // Unknown/changed connections cannot authorize rolling a
                    // marker back to completed. Keep recovery for the retry.
                    keepPreparedRecovery = true;
                }
            }
            let connectionChanged =
                !rollbackSucceeded &&
                (metadataAccepted || replacementStarted) &&
                error instanceof XtreamCatalogConnectionChangedError;
            if (!connectionChanged && replacementStarted) {
                try {
                    await this.commit.assertCurrent(playlist);
                } catch (checkError) {
                    connectionChanged =
                        checkError instanceof
                        XtreamCatalogConnectionChangedError;
                }
            }
            if (connectionChanged) {
                incomplete.clear();
                // Accepted metadata can enable retained caches from the old
                // endpoint before replacement starts. They also need retry.
                (acceptedConnectionChanged || !replaced.size
                    ? types
                    : replaced
                ).forEach((type) => incomplete.add(type));
            }
            if (
                !replacementStarted &&
                !acceptedConnectionChanged &&
                !keepPreparedRecovery &&
                snapshot &&
                this.pending.getSnapshotOrThrow(playlist._id)?.revision ===
                    snapshot.revision
            ) {
                // The merged journal may contain watches from before this attempt.
                if (createdHistoryRecovery)
                    await clearCatalogHistoryRecovery(this.db, playlist._id);
                if (!this.pending.clear(playlist._id, snapshot.state))
                    throw new Error('Could not cancel source recovery.', cause);
            }
            // Native writes commit in chunks. A retry must not reuse a partial
            // catalog and then consume history for content it never imported.
            let cleanupFailed = false;
            for (const type of incomplete) {
                try {
                    try {
                        await this.db.setXtreamImportStatus(
                            playlist._id,
                            type,
                            'failed'
                        );
                    } finally {
                        const cleared = await this.db.clearXtreamImportCache(
                            playlist._id,
                            type
                        );
                        cleanupFailed ||= !cleared;
                    }
                } catch {
                    cleanupFailed = true;
                }
            }
            if (!cleanupFailed && !connectionChanged && updateDate !== false)
                return { updateDate, recoveryFailed: true };
            notifyFailedStartup = startup !== undefined && replacementStarted;
            if (cleanupFailed) throw new Error(CACHE_CLEANUP_FAILED, cause);
            if (error === STARTUP_REFRESH_SUPERSEDED) return false;
            throw error;
        } finally {
            this.progressState.set(null);
            release();
            if (notifyFailedStartup)
                this.activity.notifyLiveCatalogReplacement(playlist._id, true);
        }
    }
}
