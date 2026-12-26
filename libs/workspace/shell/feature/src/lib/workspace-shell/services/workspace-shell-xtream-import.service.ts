import { computed, effect, inject, Injectable, signal } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import { PlaylistRefreshActionService } from '@iptvnator/playlist/shared/ui';
import type { CatalogSyncView } from '@iptvnator/ui/components';
import { RuntimeCapabilitiesService } from '@iptvnator/services';
import { injectTranslationTick } from '@iptvnator/services/translation-tick';
import {
    XTREAM_LOCAL_LOAD_OVERLAY_DELAY_MS,
    type XtreamImportPhaseTone,
} from './helpers/workspace-shell-constants';
import {
    buildXtreamImportDetailLabel,
    buildXtreamImportPhaseLabel,
    buildXtreamImportPhaseTone,
    buildXtreamImportProgressLabel,
    buildXtreamImportSourceLabel,
    buildXtreamImportTypeLabel,
    buildXtreamRefreshPreparationPhaseLabel,
    buildXtreamRefreshPreparationTone,
    buildXtreamRefreshPreparationProgressLabel,
    formatLocalizedNumber,
} from './helpers/workspace-shell-import-labels';
import {
    buildXtreamCatalogSyncView,
    toCatalogSyncType,
} from './helpers/workspace-shell-catalog-sync';
import { WorkspaceShellRouteStateService } from './workspace-shell-route-state.service';
import { WorkspacePortalStoresService } from './portal-stores/workspace-portal-stores.service';

@Injectable()
export class WorkspaceShellXtreamImportService {
    // `null` until an Xtream route loads the store: then nothing imports.
    private readonly xtreamStore = inject(WorkspacePortalStoresService).xtream;
    private readonly playlistRefreshAction = inject(
        PlaylistRefreshActionService
    );
    private readonly runtime = inject(RuntimeCapabilitiesService);
    private readonly translate = inject(TranslateService);
    private readonly routeState = inject(WorkspaceShellRouteStateService);

    private readonly languageTick = injectTranslationTick();

    isSourceBusy(playlistId: string): boolean {
        return (
            this.refreshPreparation()?.playlistId === playlistId ||
            (!!this.xtreamStore()?.isImporting() &&
                this.xtreamStore()?.playlistId() === playlistId)
        );
    }

    private get isElectron(): boolean {
        return this.runtime.isElectron;
    }

    private readonly translateText = (
        key: string,
        params?: Record<string, string | number>
    ): string => this.translate.instant(key, params);

    readonly xtreamImportCount = computed(
        () => this.xtreamStore()?.getImportCount() ?? 0
    );
    readonly xtreamItemsToImport = computed(
        () => this.xtreamStore()?.itemsToImport() ?? 0
    );
    readonly refreshPreparation = this.playlistRefreshAction.refreshPreparation;
    readonly activeRefreshPreparation = computed(
        () => this.refreshPreparation() ?? null
    );
    readonly xtreamActiveImportCount = computed(() => {
        const preparation = this.activeRefreshPreparation();
        return preparation
            ? (preparation.current ?? 0)
            : (this.xtreamStore()?.activeImportCurrentCount() ?? 0);
    });
    readonly xtreamActiveItemsToImport = computed(() => {
        const preparation = this.activeRefreshPreparation();
        return preparation
            ? (preparation.total ?? 0)
            : (this.xtreamStore()?.activeImportTotalCount() ?? 0);
    });
    readonly xtreamImportPhase = computed(
        () => this.xtreamStore()?.currentImportPhase() ?? null
    );
    readonly isCancellingXtreamImport = computed(
        () => this.xtreamStore()?.isCancellingImport() ?? false
    );

    readonly canCancelXtreamImport = computed(
        () =>
            this.isElectron &&
            Boolean(this.xtreamStore()?.activeImportSessionId()) &&
            !this.isCancellingXtreamImport()
    );
    /** Whether the current route is waiting on an import or refresh. */
    private readonly isOverlayWanted = computed(() => {
        const route = this.routeState.currentRoute();
        const context = this.routeState.currentContext();
        const section = this.routeState.currentSection();
        const hasRefreshPreparation = Boolean(this.refreshPreparation());

        if (route.kind === 'dashboard') {
            return hasRefreshPreparation;
        }

        if (context?.provider !== 'xtreams') {
            return false;
        }

        const isImportDrivenSection =
            section === 'vod' ||
            section === 'live' ||
            section === 'series' ||
            section === 'search' ||
            section === 'recently-added';
        if (!isImportDrivenSection) {
            return false;
        }

        if (this.isRefreshPreparationRunningForPlaylist(context.playlistId)) {
            return true;
        }
        // After a refresh the content stays gated until the parked user
        // data is replayed, which happens only once every type is saved.
        if (this.xtreamStore()?.isAwaitingRestoreImport()) {
            return true;
        }
        if (!this.isImportRunning()) {
            return false;
        }

        // A catalog section waits only for its own type: the import
        // publishes each type as soon as it is saved, and the rest keeps
        // loading behind the header sync indicator. Search and Recently
        // added read every type, so they wait for the whole import.
        // The store may still hold the source that was open before: its
        // import keeps publishing types while the routed source waits.
        // A section that already shows the first page of its saved list has
        // something to look at: the rest arrives under it, not behind a pane.
        const store = this.xtreamStore();
        const sectionType = toCatalogSyncType(section);
        return sectionType && store?.playlistId() === context.playlistId
            ? store.contentLoadStateByType()[sectionType] !== 'ready' &&
                  !(
                      store.selectedContentType() === sectionType &&
                      store.catalogHeadItems()
                  )
            : true;
    });

    /**
     * Remote imports (the store flags `isImporting` for every phase except
     * `loading-cached`) and refresh preparation of the shown playlist (any
     * on the dashboard) show the overlay at once. A session that has only
     * read the saved catalog so far waits `XTREAM_LOCAL_LOAD_OVERLAY_DELAY_MS`,
     * so a warm open never flashes it, even while another playlist prepares
     * a refresh.
     */
    private readonly isOverlayImmediate = computed(() => {
        if (
            this.xtreamStore()?.isImporting() ||
            this.xtreamStore()?.isAwaitingRestoreImport()
        ) {
            return true;
        }
        if (this.routeState.currentRoute().kind === 'dashboard') {
            return Boolean(this.refreshPreparation());
        }
        const playlistId = this.routeState.currentContext()?.playlistId;
        return (
            playlistId !== undefined &&
            this.isRefreshPreparationRunningForPlaylist(playlistId)
        );
    });
    private readonly localLoadDelayElapsed = signal(false);

    readonly showXtreamImportOverlay = computed(
        () =>
            this.isOverlayWanted() &&
            (this.isOverlayImmediate() || this.localLoadDelayElapsed())
    );

    /**
     * Header sync indicator: shown while a remote import runs for the
     * loaded source, one row per enabled content type. `null` hides it,
     * which covers warm opens that only read the saved catalog.
     */
    readonly catalogSyncView = computed<CatalogSyncView | null>(() => {
        this.languageTick();
        const store = this.xtreamStore();
        if (
            !store ||
            !this.isImportRunning() ||
            !store.isImporting() ||
            this.activeRefreshPreparation()
        ) {
            return null;
        }

        return buildXtreamCatalogSyncView({
            // Only the SQLite catalog honors the per-source type selection.
            enabledTypes: this.isElectron
                ? store.currentPlaylist()?.xtreamContentTypes
                : undefined,
            loadStates: store.contentLoadStateByType(),
            activeType: store.activeImportContentType(),
            current: store.activeImportCurrentCount(),
            total: store.activeImportTotalCount(),
            cancelling: this.isCancellingXtreamImport(),
            canCancel: this.canCancelXtreamImport(),
            sectionsOpen: !store.isAwaitingRestoreImport(),
            translate: this.translateText,
            formatNumber: (value) =>
                formatLocalizedNumber(
                    value,
                    this.translate.currentLang,
                    this.translate.defaultLang
                ),
        });
    });

    readonly xtreamImportTitleLabel = computed(() => {
        this.languageTick();
        if (this.activeRefreshPreparation()) {
            return this.translateText('WORKSPACE.SHELL.XTREAM_REFRESH_TITLE');
        }

        return this.translateText('WORKSPACE.SHELL.XTREAM_IMPORT_TITLE');
    });

    readonly xtreamImportTypeLabel = computed(() => {
        this.languageTick();
        return buildXtreamImportTypeLabel(
            this.xtreamStore()?.activeImportContentType() ?? null,
            this.translateText
        );
    });

    readonly xtreamImportProgressLabel = computed(() => {
        this.languageTick();
        const formatNumber = (value: number): string =>
            formatLocalizedNumber(
                value,
                this.translate.currentLang,
                this.translate.defaultLang
            );
        const preparation = this.activeRefreshPreparation();

        if (preparation) {
            return buildXtreamRefreshPreparationProgressLabel(
                this.xtreamActiveImportCount(),
                this.xtreamActiveItemsToImport(),
                this.translateText,
                formatNumber
            );
        }

        return buildXtreamImportProgressLabel(
            this.xtreamImportTypeLabel(),
            this.xtreamActiveImportCount(),
            this.xtreamActiveItemsToImport(),
            this.translateText,
            formatNumber
        );
    });

    readonly xtreamImportPhaseTone = computed<XtreamImportPhaseTone>(() => {
        const preparation = this.activeRefreshPreparation();
        if (preparation) {
            return buildXtreamRefreshPreparationTone(preparation.phase);
        }

        return buildXtreamImportPhaseTone(this.xtreamImportPhase());
    });

    readonly xtreamImportSourceLabel = computed(() => {
        this.languageTick();
        return buildXtreamImportSourceLabel(
            this.xtreamImportPhaseTone(),
            this.translateText
        );
    });

    readonly xtreamImportPhaseLabel = computed(() => {
        this.languageTick();
        const preparation = this.activeRefreshPreparation();

        if (preparation) {
            return buildXtreamRefreshPreparationPhaseLabel(
                preparation.phase,
                this.translateText
            );
        }

        return buildXtreamImportPhaseLabel(
            this.xtreamImportPhase(),
            this.translateText
        );
    });

    readonly xtreamImportDetailLabel = computed(() => {
        this.languageTick();
        if (this.activeRefreshPreparation()) {
            return this.translateText(
                this.xtreamImportPhaseTone() === 'remote'
                    ? 'WORKSPACE.SHELL.XTREAM_IMPORT_DETAIL_REMOTE'
                    : 'WORKSPACE.SHELL.XTREAM_REFRESH_DETAIL_LOCAL'
            );
        }

        return buildXtreamImportDetailLabel(
            this.xtreamImportPhase(),
            this.xtreamImportPhaseTone(),
            this.translateText
        );
    });

    constructor() {
        // Restart the delay for every wait: it runs from the moment the
        // route starts waiting and resets as soon as the wait ends.
        effect((onCleanup) => {
            if (!this.isOverlayWanted()) {
                this.localLoadDelayElapsed.set(false);
                return;
            }
            const timer = setTimeout(
                () => this.localLoadDelayElapsed.set(true),
                XTREAM_LOCAL_LOAD_OVERLAY_DELAY_MS
            );
            onCleanup(() => clearTimeout(timer));
        });
    }

    readonly isImportRunning = computed(
        () =>
            !this.xtreamStore()?.contentInitBlockReason() &&
            Boolean(this.xtreamStore()?.activeImportSessionId())
    );
    readonly isRefreshPreparationRunning = computed(() =>
        Boolean(this.activeRefreshPreparation())
    );

    isRefreshPreparationRunningForPlaylist(playlistId: string): boolean {
        return this.refreshPreparation()?.playlistId === playlistId;
    }

    cancelXtreamImport(): void {
        void this.xtreamStore()?.cancelImport();
    }
}
