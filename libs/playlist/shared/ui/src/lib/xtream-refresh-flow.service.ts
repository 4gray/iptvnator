import { inject, Injectable, Injector, signal } from '@angular/core';
import { Router } from '@angular/router';
import { Store } from '@ngrx/store';
import { TranslateService } from '@ngx-translate/core';
import { NotificationService } from '@iptvnator/services/notifications';
import { DialogService } from '@iptvnator/ui/components';
import {
    DataService,
    DatabaseService,
    type DbOperationEvent,
    isDbAbortError,
    SourceActivityService,
    XtreamPendingRestoreService,
} from '@iptvnator/services';
import { resetHostConnectivityGuard } from '@iptvnator/services/host-connectivity-reset';
import { PlaylistActions } from '@iptvnator/m3u-state';
import {
    PlaylistMeta,
    getXtreamContentRoute,
    normalizeXtreamContentTypes,
    sourceDialogSubtitle,
    XTREAM_CONTENT_TYPES,
    type XtreamBackupRecentlyViewedItem,
    type XtreamPendingRestoreState,
} from '@iptvnator/shared/interfaces';
import {
    createLogger,
    measureRendererPerformancePhase,
    RENDERER_PERFORMANCE_PHASE,
} from '@iptvnator/shared/logging';

const logger = createLogger('Playlist refresh');

/**
 * Kill switch: `off` restores the refresh that removes the saved catalog
 * before the source is asked for a new one. Registered, remove by 0.29.
 */
const IN_PLACE_KILL_SWITCH = 'iptvnator.xtreamRefreshInPlace';

const IN_PLACE_ERROR_KEYS = {
    emptied: 'HOME.PLAYLISTS.REFRESH_XTREAM_DIALOG.EMPTY_CATALOG',
    failed: 'HOME.PLAYLISTS.REFRESH_XTREAM_DIALOG.ERROR_KEPT',
    incomplete: 'HOME.PLAYLISTS.REFRESH_XTREAM_DIALOG.ERROR',
} as const;

function isInPlaceRefreshDisabled(): boolean {
    try {
        return localStorage.getItem(IN_PLACE_KILL_SWITCH) === 'off';
    } catch {
        return false;
    }
}

/** Identifies one confirmed run, so a reporter can scope its own state to it. */
export interface XtreamRefreshRun {
    readonly playlistId: string;
    readonly operationId: string;
}

/**
 * How an entry point shows that the refresh is working. The flow itself owns no
 * busy state: the header action renders one global preparation overlay while
 * the sources page renders a per-row indicator, and those cannot be unified
 * without changing what either page looks like.
 */
export interface XtreamRefreshProgressReporter {
    /**
     * Re-checked after the user confirms. The dialog is asynchronous, so the
     * playlist may have picked up another operation (or this very refresh) in
     * the meantime.
     */
    isBusy(playlistId: string): boolean;

    /** Marks the run busy. Runs synchronously, before anything is awaited. */
    begin(run: XtreamRefreshRun): void;

    /** Progress from the delete worker. */
    report(run: XtreamRefreshRun, event: DbOperationEvent): void;

    /** Clears the busy state. Always runs, including after an abort. */
    end(run: XtreamRefreshRun): void;

    /**
     * Optional pause between `begin()` and the destructive work, for a reporter
     * whose indicator needs a paint opportunity — a small cached playlist can
     * otherwise finish deleting before its progress UI ever appears.
     */
    waitForVisibleProgress?(): Promise<void>;
}

/**
 * The destructive Xtream refresh: drop the cached catalog, park the user data
 * that must survive it, and navigate so the portal route re-imports everything.
 *
 * This lives on its own because it has two entry points — the shared playlist
 * refresh action and the Workspace sources page — that differ only in how they
 * report progress. They used to be two near-identical implementations, and a
 * connectivity-guard fix applied to one of them looked applied to both (#1421).
 */
@Injectable({ providedIn: 'root' })
export class XtreamRefreshFlowService {
    private readonly router = inject(Router);
    private readonly store = inject(Store);
    private readonly translate = inject(TranslateService);
    private readonly notifications = inject(NotificationService);
    private readonly dialogService = inject(DialogService);
    private readonly databaseService = inject(DatabaseService);
    private readonly dataService = inject(DataService);
    private readonly injector = inject(Injector);
    private readonly pendingRestoreService = inject(
        XtreamPendingRestoreService
    );
    private readonly activity = inject(SourceActivityService);

    /**
     * Playlists with a destructive run in flight, across every entry point.
     *
     * A reporter only ever knows its own: the header action tracks one global
     * flag, the sources row tracks its own id set, and neither disables the
     * other's button. Both can therefore be confirmed for the same playlist
     * inside the delete window, and the second run would collect an
     * already-emptied catalog and park it over the first run's snapshot —
     * losing favorites, history, hidden categories and playback positions on
     * re-import. This service is the only place that sees both.
     */
    private readonly activeRefreshPlaylistIds = signal<ReadonlySet<string>>(
        new Set()
    );

    /**
     * Whether a destructive run is in flight for the playlist. Opening the
     * playlist meanwhile would start its import against a half-deleted
     * catalog, before the user data to restore has been parked.
     */
    isRunning(playlistId: string): boolean {
        return this.activeRefreshPlaylistIds().has(playlistId);
    }

    private setRunning(playlistId: string, running: boolean): void {
        this.activeRefreshPlaylistIds.update((current) => {
            const next = new Set(current);
            if (running) {
                next.add(playlistId);
            } else {
                next.delete(playlistId);
            }
            return next;
        });
    }

    /**
     * Asks for confirmation, then deletes and re-imports the playlist. Callers
     * keep their own entry-point guard (a disabled button, a pending row) —
     * this only re-checks `reporter.isBusy()` once the dialog is confirmed.
     */
    confirmAndRefresh(
        item: PlaylistMeta,
        reporter: XtreamRefreshProgressReporter
    ): void {
        this.dialogService.openConfirmDialog({
            title: this.translate.instant(
                'HOME.PLAYLISTS.REFRESH_XTREAM_DIALOG.TITLE'
            ),
            subtitle: sourceDialogSubtitle(item, (key) =>
                this.translate.instant(key)
            ),
            message: this.translate.instant(
                'HOME.PLAYLISTS.REFRESH_XTREAM_DIALOG.MESSAGE'
            ),
            confirmLabel: this.translate.instant('HOME.PLAYLISTS.REFRESH'),
            width: '400px',
            onConfirm: () => this.runRefresh(item, reporter),
        });
    }

    /**
     * Drops the cached catalog without importing it again, to free disk
     * space (Settings → Storage). The user data is parked exactly as for a
     * refresh, so the import that runs when the source is next opened
     * restores it. Resolves to whether the catalog was deleted.
     */
    clearCatalog(
        item: PlaylistMeta,
        reporter: XtreamRefreshProgressReporter
    ): Promise<boolean> {
        return this.runRefresh(item, reporter, false);
    }

    /**
     * Parks favorites, history and playback state durably before the catalog
     * is deleted, so the import that follows restores them.
     */
    private async parkUserData(item: PlaylistMeta): Promise<void> {
        // Migrate an older parked favorite list before replacing its state.
        // A durable receipt prevents replay after an explicit user removal.
        const pending = this.pendingRestoreService.getOrThrow(item._id);
        if (pending) {
            await this.databaseService.restoreXtreamFavoriteSnapshots(
                item._id,
                pending.favorites,
                pending.favoritesRestoreId
            );
        }

        const recovery = await import('./xtream-refresh-recovery');
        const deferred = this.injector.get(
            recovery.XtreamDeferredCatalogRestoreService
        );
        if (pending && !pending.preservePlaybackPositions) {
            // An unfinished explicit archive keeps its authoritative state.
            await recovery.clearCatalogHistoryRecovery(
                this.databaseService,
                item._id
            );
        } else {
            let state: XtreamPendingRestoreState;
            let archivedHistory: XtreamBackupRecentlyViewedItem[];
            if (pending) {
                const legacy =
                    await recovery.prepareLegacyCatalogHistoryRecovery(
                        this.databaseService,
                        deferred,
                        item._id,
                        pending
                    );
                const catalogSnapshot =
                    pending.catalogSnapshot ??
                    (legacy
                        ? {
                              key: legacy.key,
                              generation: legacy.generation,
                          }
                        : undefined);
                state = {
                    ...pending,
                    recentlyViewed: [],
                    hiddenCategories: (
                        await recovery.readCatalogRecoveryVisibility(
                            this.databaseService,
                            item._id,
                            pending.hiddenCategories
                        )
                    ).hiddenCategories,
                    ...(catalogSnapshot ? { catalogSnapshot } : {}),
                };
                const archive = deferred.getSnapshot(item._id);
                const ownsArchive =
                    pending.catalogSnapshot?.key === archive.key &&
                    pending.catalogSnapshot.generation === archive.generation;
                archivedHistory = ownsArchive
                    ? archive.state.recentlyViewed
                    : [];
            } else {
                const captured =
                    await recovery.captureCatalogCacheRecoveryState(
                        this.databaseService,
                        deferred,
                        item._id,
                        normalizeXtreamContentTypes(item.xtreamContentTypes)
                    );
                state = captured.state;
                archivedHistory = captured.archivedHistory;
            }
            if (!this.pendingRestoreService.set(item._id, state))
                throw new Error(
                    `Parking pending restore state for "${item._id}" failed.`
                );
            await recovery.beginCatalogHistoryRecovery(
                this.databaseService,
                item._id,
                XTREAM_CONTENT_TYPES,
                archivedHistory
            );
        }
    }

    /** Reports its own outcome; resolves true when the catalog was replaced. */
    private async refreshInPlace(
        item: PlaylistMeta,
        run: XtreamRefreshRun,
        reporter: XtreamRefreshProgressReporter
    ): Promise<boolean> {
        const { refreshXtreamCatalogInPlace } =
            await import('./xtream-refresh-in-place');
        const outcome = await refreshXtreamCatalogInPlace(
            {
                injector: this.injector,
                database: this.databaseService,
                router: this.router,
                store: this.store,
                hasPendingRestore: () => this.hasPendingRestore(item._id),
                report: (event) => reporter.report(run, event),
                ownHolds: () => this.activity.holds(item._id),
                onError: (error) =>
                    logger.error('Error refreshing Xtream playlist:', error),
            },
            item
        );
        if (outcome === 'refreshed') {
            this.notifications.success(
                'HOME.PLAYLISTS.PLAYLIST_UPDATE_SUCCESS'
            );
        } else {
            this.notifications.error(IN_PLACE_ERROR_KEYS[outcome]);
        }
        return outcome === 'refreshed';
    }

    private hasPendingRestore(playlistId: string): boolean {
        try {
            return Boolean(this.pendingRestoreService.getOrThrow(playlistId));
        } catch {
            return true;
        }
    }

    private async runRefresh(
        item: PlaylistMeta,
        reporter: XtreamRefreshProgressReporter,
        reimport = true
    ): Promise<boolean> {
        // The shared registry also holds deletes, the startup auto-refresh
        // and M3U refreshes from either entry point.
        if (
            this.isRunning(item._id) ||
            this.activity.isBusy(item._id) ||
            reporter.isBusy(item._id)
        ) {
            return false;
        }

        const operationId =
            this.databaseService.createOperationId('xtream-refresh');
        const run: XtreamRefreshRun = { playlistId: item._id, operationId };
        reporter.begin(run);
        this.setRunning(item._id, true);
        const release = this.activity.begin([item._id]);

        try {
            // Before anything destructive: this deletes the cached catalog and
            // then forces a route bootstrap whose status request an open
            // connectivity guard would fast-fail, leaving the user with no
            // catalog at all until the cooldown expires. Both entry points
            // reach the reset through here, which is the point of the shared
            // flow — see docs/architecture/host-connectivity-guard.md.
            if (reimport) {
                await resetHostConnectivityGuard(
                    this.dataService,
                    item.serverUrl
                );
            }
            // A parked restore means the saved catalog is already gone or
            // incomplete: only the import of the opened source finishes it.
            // A source with no section selected has nothing to download.
            if (
                reimport &&
                !isInPlaceRefreshDisabled() &&
                normalizeXtreamContentTypes(item.xtreamContentTypes).length &&
                !this.pendingRestoreService.getOrThrow(item._id)
            ) {
                await reporter.waitForVisibleProgress?.();
                return await this.refreshInPlace(item, run, reporter);
            }
            if (reimport) {
                // Show immediate feedback — deletion can take several seconds
                // for large playlists.
                this.notifications.info(
                    'HOME.PLAYLISTS.REFRESH_XTREAM_DIALOG.STARTED',
                    undefined,
                    { duration: 'short' }
                );
            }
            await reporter.waitForVisibleProgress?.();

            await this.parkUserData(item);

            // Recovery is durable before deletion. Current positions remain in
            // their own store; the cache policy never rewinds them on retry.
            const deleteCatalog =
                this.databaseService.deleteXtreamPlaylistContent(item._id, {
                    operationId,
                    contentTypes: item.xtreamContentTypes,
                    onEvent: (event) => reporter.report(run, event),
                });
            const updateDate = Date.now();
            await Promise.all([
                deleteCatalog,
                this.databaseService.updateXtreamPlaylistDetails({
                    id: item._id,
                    updateDate,
                }),
            ]);

            // Update the timestamp in NgRx / IndexedDB
            measureRendererPerformancePhase(
                RENDERER_PERFORMANCE_PHASE.XTREAM_REFRESH_META,
                () =>
                    this.store.dispatch(
                        PlaylistActions.updatePlaylistMeta({
                            playlist: { ...item, updateDate },
                        })
                    ),
                () => ({ items: 1 })
            );

            // The new update date is what makes an already opened account
            // bootstrap again; a plain clear stops here and leaves the import
            // to whenever the account is next opened.
            if (!reimport) return true;

            // Navigate to the playlist to trigger re-import
            const section = getXtreamContentRoute(item.xtreamContentTypes);
            await this.router.navigate([
                '/workspace',
                'xtreams',
                item._id,
                ...(section ? [section] : []),
            ]);
            return true;
        } catch (error) {
            if (!isDbAbortError(error)) {
                logger.error('Error refreshing Xtream playlist:', error);
                // The storage page reports its own failure.
                if (reimport) {
                    this.notifications.error(
                        'HOME.PLAYLISTS.REFRESH_XTREAM_DIALOG.ERROR'
                    );
                }
            }
            return false;
        } finally {
            this.setRunning(item._id, false);
            release();
            reporter.end(run);
        }
    }
}
