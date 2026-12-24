import {
    computed,
    effect,
    EnvironmentInjector,
    inject,
    Injectable,
    signal,
    untracked,
} from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import { normalizeDateLocale } from '@iptvnator/pipes';
import type { StalkerCatalogSyncService } from '@iptvnator/portal/stalker/data-access';
import { injectTranslationTick, SettingsStore } from '@iptvnator/services';
import type {
    CatalogSyncAction,
    CatalogSyncView,
} from '@iptvnator/ui/components';
import { formatLocalizedNumber } from './helpers/workspace-shell-import-labels';
import {
    buildStalkerCatalogSyncView,
    stalkerCatalogSyncPrimaryAction,
} from './helpers/workspace-shell-stalker-catalog-sync';
import { WorkspaceShellRouteStateService } from './workspace-shell-route-state.service';

/**
 * Header sync button of a Stalker source: the experimental, opt-in local
 * copy of its movie and series catalog. Without the setting, and in the
 * browser build, a Stalker source has no sync button at all.
 */
@Injectable()
export class WorkspaceShellStalkerCatalogSyncService {
    private readonly injector = inject(EnvironmentInjector);
    private readonly routeState = inject(WorkspaceShellRouteStateService);
    private readonly settings = inject(SettingsStore);
    private readonly translate = inject(TranslateService);
    private readonly languageTick = injectTranslationTick();
    private readonly sync = signal<StalkerCatalogSyncService | null>(null);

    private readonly translateText = (
        key: string,
        params?: Record<string, string | number>
    ): string => this.translate.instant(key, params);

    /** The routed Stalker source, while the experiment is switched on. */
    private readonly playlist = computed(() => {
        const context = this.routeState.currentContext();
        const playlist = this.routeState.activePlaylist();
        return this.settings.stalkerCatalogLab?.() === true &&
            typeof window !== 'undefined' &&
            typeof window.electron?.dbSaveStalkerCatalogPage === 'function' &&
            context?.provider === 'stalker' &&
            playlist?._id === context.playlistId
            ? playlist
            : null;
    });

    /** The stored copy of the routed source, per content type. */
    readonly catalogTypes = computed(() => {
        const playlist = this.playlist();
        return playlist
            ? (this.sync()?.snapshot(playlist._id)?.types ?? null)
            : null;
    });

    readonly view = computed<CatalogSyncView | null>(() => {
        this.languageTick();
        const playlist = this.playlist();
        const snapshot = playlist ? this.sync()?.snapshot(playlist._id) : null;
        if (!playlist || !snapshot) {
            return null;
        }
        const locale = normalizeDateLocale(
            this.translate.currentLang || this.translate.defaultLang
        );
        return buildStalkerCatalogSyncView({
            types: snapshot.types,
            activeType: snapshot.activeType,
            sourceTitle: playlist.title ?? '',
            formatTime: (iso) =>
                new Intl.DateTimeFormat(locale, {
                    year: 'numeric',
                    month: 'short',
                    day: 'numeric',
                    hour: 'numeric',
                    minute: '2-digit',
                }).format(new Date(iso)),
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
        effect(() => {
            // Switching the experiment off also takes the Stop button away,
            // so nothing may keep reading a portal behind it.
            if (this.settings.stalkerCatalogLab?.() !== true) {
                const sync = untracked(this.sync);
                void sync?.stopAll();
                return;
            }
            const playlist = this.playlist();
            if (!playlist) {
                return;
            }
            untracked(() => void this.open(playlist));
        });
    }

    private isEnabled(): boolean {
        return this.settings.stalkerCatalogLab?.() === true;
    }

    /** Start, continue or refresh; Stop while it runs; or remove the copy. */
    runAction(action: CatalogSyncAction = 'primary'): void {
        const playlist = this.playlist();
        const sync = this.sync();
        const snapshot = playlist ? sync?.snapshot(playlist._id) : null;
        if (!playlist || !sync || !snapshot) {
            return;
        }
        if (action === 'secondary') {
            void sync.remove(playlist._id);
        } else if (stalkerCatalogSyncPrimaryAction(snapshot.types) === 'stop') {
            void sync.stop(playlist._id);
        } else {
            void sync.start(playlist);
        }
    }

    /** Loads the crawl on first use and reads the source's stored state. */
    private async open(
        playlist: NonNullable<ReturnType<typeof this.playlist>>
    ): Promise<void> {
        let sync = this.sync();
        if (!sync) {
            const { StalkerCatalogSyncService } =
                await import('./portal-stores/stalker-catalog-sync-loader');
            sync = this.injector.get(StalkerCatalogSyncService);
            this.sync.set(sync);
        }
        // The setting may have been switched off while the crawl was loading
        // or while the stored state is read: nothing may resume then.
        await sync.open(playlist, () => this.isEnabled());
    }
}
