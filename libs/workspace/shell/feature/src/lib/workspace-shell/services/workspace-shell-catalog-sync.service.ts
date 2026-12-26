import {
    computed,
    DestroyRef,
    effect,
    inject,
    Injectable,
    signal,
} from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import { normalizeDateLocale } from '@iptvnator/pipes';
import type {
    CatalogSyncAction,
    CatalogSyncView,
} from '@iptvnator/ui/components';
import { RuntimeCapabilitiesService } from '@iptvnator/services';
import { injectTranslationTick } from '@iptvnator/services/translation-tick';
import { withBackgroundSync } from './helpers/workspace-shell-background-sync';
import { buildXtreamCatalogIdleView } from './helpers/workspace-shell-catalog-sync';
import { formatLocalizedNumber } from './helpers/workspace-shell-import-labels';
import { WorkspacePortalStoresService } from './portal-stores/workspace-portal-stores.service';
import { WorkspaceShellHeaderService } from './workspace-shell-header.service';
import { WorkspaceShellRouteStateService } from './workspace-shell-route-state.service';
import { WorkspaceShellStalkerCatalogSyncService } from './workspace-shell-stalker-catalog-sync.service';
import { WorkspaceShellXtreamImportService } from './workspace-shell-xtream-import.service';

/** How long the check mark stays after a sync has finished. */
export const CATALOG_SYNC_DONE_FLASH_MS = 4000;

/**
 * Header sync button. A Stalker source with the local-copy experiment has
 * its own view (`WorkspaceShellStalkerCatalogSyncService`); the rest of this
 * service is the Xtream source. While an import runs it shows
 * the progress per content type; otherwise it rests as a sync icon whose
 * panel tells what the saved catalog holds and offers Refresh. A ring
 * that only existed during an import was gone within seconds on a fast
 * source, and Refresh had no visible home.
 */
@Injectable()
export class WorkspaceShellCatalogSyncService {
    private readonly xtreamStore = inject(WorkspacePortalStoresService).xtream;
    private readonly xtreamImport = inject(WorkspaceShellXtreamImportService);
    private readonly header = inject(WorkspaceShellHeaderService);
    private readonly routeState = inject(WorkspaceShellRouteStateService);
    private readonly stalkerSync = inject(
        WorkspaceShellStalkerCatalogSyncService
    );
    private readonly runtime = inject(RuntimeCapabilitiesService);
    private readonly translate = inject(TranslateService);
    private readonly languageTick = injectTranslationTick();
    private readonly justFinished = signal(false);
    /** A sync has ended and its catalog is not published yet. */
    private readonly awaitingResult = signal(false);

    private readonly translateText = (
        key: string,
        params?: Record<string, string | number>
    ): string => this.translate.instant(key, params);

    /** The saved catalog of the routed source, once it can be browsed. */
    private readonly restingStore = computed(() => {
        const store = this.xtreamStore();
        const context = this.routeState.currentContext();
        // Only the SQLite catalog can be refreshed, so the browser build
        // keeps the button for the duration of an import.
        if (
            !store ||
            !this.runtime.supportsXtreamSqliteDataSource ||
            context?.provider !== 'xtreams' ||
            store.playlistId() !== context.playlistId ||
            // The store publishes the catalog a moment after the session
            // ends; the button must not blink out for that moment.
            (!store.isContentInitialized() && !this.awaitingResult()) ||
            store.isContentBlocked() ||
            this.xtreamImport.activeRefreshPreparation()
        ) {
            return null;
        }
        return store;
    });

    /** The routed source is in the first, deleting phase of a refresh. */
    private readonly isPreparingRefresh = computed(() => {
        const context = this.routeState.currentContext();
        return (
            context?.provider === 'xtreams' &&
            this.xtreamImport.activeRefreshPreparation()?.playlistId ===
                context.playlistId
        );
    });

    /** The shared store holds the source the route shows. */
    private readonly isRoutedSourceLoaded = computed(() => {
        const context = this.routeState.currentContext();
        return (
            context?.provider === 'xtreams' &&
            this.xtreamStore()?.playlistId() === context.playlistId
        );
    });

    /** The button with the syncs of the sources that are not on screen. */
    readonly view = computed<CatalogSyncView | null>(() =>
        withBackgroundSync(
            this.sourceView(),
            this.stalkerSync.backgroundJobs(),
            this.translateText
        )
    );

    private readonly sourceView = computed<CatalogSyncView | null>(() => {
        this.languageTick();
        const stalkerView = this.stalkerSync.view();
        if (stalkerView) {
            return stalkerView;
        }
        // The store outlives the route: a sync of the source the user left
        // must not put its progress and Stop action into another header.
        const isRoutedSource = this.isRoutedSourceLoaded();
        const syncing = this.xtreamImport.catalogSyncView();
        if (syncing && isRoutedSource) {
            return syncing;
        }
        const isRefreshing =
            this.isPreparingRefresh() ||
            (isRoutedSource &&
                Boolean(this.xtreamStore()?.isAwaitingRestoreImport()));
        if (isRefreshing || (isRoutedSource && this.awaitingResult())) {
            // Between the phases of a refresh, and until a finished sync
            // is published, there is nothing to count: keep a plain ring
            // so the button never blinks out or falls back to rest.
            return {
                title: this.translateText('WORKSPACE.SHELL.CATALOG_SYNC_TITLE'),
                status: isRefreshing
                    ? this.translateText(
                          'WORKSPACE.SHELL.CATALOG_SYNC_STATUS_REFRESH'
                      )
                    : '',
                ariaLabel: this.translateText(
                    'WORKSPACE.SHELL.CATALOG_SYNC_BUTTON'
                ),
                percent: null,
                rows: [],
            };
        }
        const store = this.restingStore();
        const playlist = this.routeState.activePlaylist();
        if (!store || !playlist) {
            return null;
        }

        // A source that was never refreshed has only its import date.
        const syncedAt =
            playlist.updateDate || Date.parse(playlist.importDate ?? '') || 0;
        const locale = normalizeDateLocale(
            this.translate.currentLang || this.translate.defaultLang
        );
        return buildXtreamCatalogIdleView({
            state: this.justFinished() ? 'done' : 'idle',
            sourceTitle: playlist.title ?? '',
            updatedAt: syncedAt
                ? new Intl.DateTimeFormat(locale, {
                      year: 'numeric',
                      month: 'short',
                      day: 'numeric',
                      hour: 'numeric',
                      minute: '2-digit',
                  }).format(syncedAt)
                : null,
            enabledTypes: playlist.xtreamContentTypes,
            counts: {
                live: store.liveStreams().length,
                vod: store.vodStreams().length,
                series: store.serialStreams().length,
            },
            canRefresh: this.header.canRefreshPlaylist(),
            translate: this.translateText,
            formatNumber: (value) =>
                formatLocalizedNumber(
                    value,
                    this.translate.currentLang,
                    this.translate.defaultLang
                ),
        });
    });

    constructor() {
        let wasSyncing = false;
        let timer: ReturnType<typeof setTimeout> | undefined;
        effect(() => {
            const isSyncing = this.xtreamImport.catalogSyncView() !== null;
            if (wasSyncing && !isSyncing) {
                this.awaitingResult.set(true);
            }
            wasSyncing = isSyncing;
        });
        effect(() => {
            const store = this.xtreamStore();
            if (!this.awaitingResult() || !store) {
                return;
            }
            // A stopped or failed import gets no check mark.
            if (store.isContentBlocked() || !this.restingStore()) {
                this.awaitingResult.set(false);
                return;
            }
            if (!store.isContentInitialized()) {
                return;
            }
            this.awaitingResult.set(false);
            clearTimeout(timer);
            this.justFinished.set(true);
            timer = setTimeout(
                () => this.justFinished.set(false),
                CATALOG_SYNC_DONE_FLASH_MS
            );
        });
        inject(DestroyRef).onDestroy(() => clearTimeout(timer));
    }

    /** Stop for a running sync, Refresh for a resting catalog. */
    runAction(action: CatalogSyncAction = 'primary'): void {
        if (action !== 'primary' && action !== 'secondary') {
            this.stalkerSync.runAction(action);
            // "Stop all" counts the import of the source on screen too.
            if (
                action === 'stop-all' &&
                this.isRoutedSourceLoaded() &&
                this.xtreamImport.catalogSyncView()
            ) {
                this.xtreamImport.cancelXtreamImport();
            }
        } else if (this.stalkerSync.view()) {
            this.stalkerSync.runAction(action);
        } else if (action !== 'primary') {
            return;
        } else if (
            this.isRoutedSourceLoaded() &&
            this.xtreamImport.catalogSyncView()
        ) {
            this.xtreamImport.cancelXtreamImport();
        } else {
            this.header.refreshCurrentPlaylist();
        }
    }
}
