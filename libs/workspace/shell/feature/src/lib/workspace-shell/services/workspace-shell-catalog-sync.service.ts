import {
    computed,
    DestroyRef,
    effect,
    inject,
    Injectable,
    signal,
    untracked,
} from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import type { CatalogSyncView } from '@iptvnator/ui/components';
import {
    RuntimeCapabilitiesService,
    injectTranslationTick,
} from '@iptvnator/services';
import { buildXtreamCatalogIdleView } from './helpers/workspace-shell-catalog-sync';
import { formatLocalizedNumber } from './helpers/workspace-shell-import-labels';
import { WorkspacePortalStoresService } from './portal-stores/workspace-portal-stores.service';
import { WorkspaceShellHeaderService } from './workspace-shell-header.service';
import { WorkspaceShellRouteStateService } from './workspace-shell-route-state.service';
import { WorkspaceShellXtreamImportService } from './workspace-shell-xtream-import.service';

/** How long the check mark stays after a sync has finished. */
export const CATALOG_SYNC_DONE_FLASH_MS = 4000;

/**
 * Header sync button of an Xtream source. While an import runs it shows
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
    private readonly runtime = inject(RuntimeCapabilitiesService);
    private readonly translate = inject(TranslateService);
    private readonly languageTick = injectTranslationTick();
    private readonly justFinished = signal(false);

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
            !store.isContentInitialized() ||
            store.isContentBlocked() ||
            this.xtreamImport.activeRefreshPreparation()
        ) {
            return null;
        }
        return store;
    });

    readonly view = computed<CatalogSyncView | null>(() => {
        this.languageTick();
        const syncing = this.xtreamImport.catalogSyncView();
        if (syncing) {
            return syncing;
        }
        const store = this.restingStore();
        const playlist = this.routeState.activePlaylist();
        if (!store || !playlist) {
            return null;
        }

        const locale =
            this.translate.currentLang || this.translate.defaultLang || 'en';
        return buildXtreamCatalogIdleView({
            state: this.justFinished() ? 'done' : 'idle',
            sourceTitle: playlist.title ?? '',
            updatedAt: playlist.updateDate
                ? new Intl.DateTimeFormat(locale, {
                      year: 'numeric',
                      month: 'short',
                      day: 'numeric',
                      hour: 'numeric',
                      minute: '2-digit',
                  }).format(playlist.updateDate)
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
            // A stopped or failed import leaves no resting catalog, so it
            // gets no check mark.
            if (wasSyncing && !isSyncing && untracked(this.restingStore)) {
                clearTimeout(timer);
                this.justFinished.set(true);
                timer = setTimeout(
                    () => this.justFinished.set(false),
                    CATALOG_SYNC_DONE_FLASH_MS
                );
            }
            wasSyncing = isSyncing;
        });
        inject(DestroyRef).onDestroy(() => clearTimeout(timer));
    }

    /** Stop for a running sync, Refresh for a resting catalog. */
    runAction(): void {
        if (this.xtreamImport.catalogSyncView()) {
            this.xtreamImport.cancelXtreamImport();
        } else {
            this.header.refreshCurrentPlaylist();
        }
    }
}
