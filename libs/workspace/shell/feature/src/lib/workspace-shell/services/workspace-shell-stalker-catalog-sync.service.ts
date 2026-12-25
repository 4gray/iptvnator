import {
    computed,
    effect,
    EnvironmentInjector,
    inject,
    Injectable,
    signal,
    untracked,
} from '@angular/core';
import { Router } from '@angular/router';
import { TranslateService } from '@ngx-translate/core';
import { normalizeDateLocale } from '@iptvnator/pipes';
import type { StalkerCatalogSyncService } from '@iptvnator/portal/stalker/data-access';
import { injectTranslationTick, SettingsStore } from '@iptvnator/services';
import type {
    CatalogSyncAction,
    CatalogSyncJob,
    CatalogSyncView,
} from '@iptvnator/ui/components';
import {
    type BackgroundSyncEnding,
    buildStalkerBackgroundJob,
    isStalkerCopyInProgress,
    stalkerCopyEnding,
} from './helpers/workspace-shell-background-sync';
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
    private readonly router = inject(Router);
    private readonly sync = signal<StalkerCatalogSyncService | null>(null);
    /** Copies that ended while their source was not on screen, unseen yet. */
    private readonly ended = signal<
        Readonly<Record<string, BackgroundSyncEnding>>
    >({});
    private inProgress: readonly string[] = [];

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

    private readonly formatTime = (iso: string): string =>
        new Intl.DateTimeFormat(
            normalizeDateLocale(
                this.translate.currentLang || this.translate.defaultLang
            ),
            {
                year: 'numeric',
                month: 'short',
                day: 'numeric',
                hour: 'numeric',
                minute: '2-digit',
            }
        ).format(new Date(iso));

    private readonly formatNumber = (value: number): string =>
        formatLocalizedNumber(
            value,
            this.translate.currentLang,
            this.translate.defaultLang
        );

    readonly view = computed<CatalogSyncView | null>(() => {
        this.languageTick();
        const playlist = this.playlist();
        const snapshot = playlist ? this.sync()?.snapshot(playlist._id) : null;
        if (!playlist || !snapshot) {
            return null;
        }
        return buildStalkerCatalogSyncView({
            types: snapshot.types,
            activeType: snapshot.activeType,
            sourceTitle: playlist.title ?? '',
            formatTime: this.formatTime,
            translate: this.translateText,
            formatNumber: this.formatNumber,
        });
    });

    /**
     * Local copies of the sources that are not on screen: being read,
     * waiting their turn, or ended since the panel was last looked at.
     */
    readonly backgroundJobs = computed<readonly CatalogSyncJob[]>(() => {
        this.languageTick();
        const all = this.isEnabled() ? (this.sync()?.all() ?? {}) : {};
        const routedId = this.playlist()?._id;
        const ended = this.ended();
        const titleOf = (playlistId: string): string | null =>
            this.routeState
                .playlists()
                .find((playlist) => playlist._id === playlistId)?.title ?? null;
        const runningId = Object.keys(all).find(
            (playlistId) => all[playlistId].activeType !== null
        );
        const order = { running: 0, queued: 1, trouble: 2, done: 3 };
        return Object.entries(all)
            .filter(
                ([playlistId, snapshot]) =>
                    playlistId !== routedId &&
                    titleOf(playlistId) !== null &&
                    (isStalkerCopyInProgress(snapshot.types) ||
                        ended[playlistId] !== undefined)
            )
            .map(([playlistId, snapshot]) =>
                buildStalkerBackgroundJob({
                    playlistId,
                    types: snapshot.types,
                    activeType: snapshot.activeType,
                    ending: isStalkerCopyInProgress(snapshot.types)
                        ? null
                        : ended[playlistId],
                    runningTitle: runningId ? titleOf(runningId) : null,
                    sourceTitle: titleOf(playlistId) ?? '',
                    formatTime: this.formatTime,
                    translate: this.translateText,
                    formatNumber: this.formatNumber,
                })
            )
            .sort((a, b) => order[a.state] - order[b.state]);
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
        effect(() => {
            const all = this.sync()?.all() ?? {};
            const routedId = this.playlist()?._id;
            untracked(() => this.trackEndings(all, routedId));
        });
    }

    /** Remembers how a copy ended when nobody was looking at its source. */
    private trackEndings(
        all: ReturnType<StalkerCatalogSyncService['all']>,
        routedId: string | undefined
    ): void {
        const before = this.inProgress;
        this.inProgress = Object.keys(all).filter((playlistId) =>
            isStalkerCopyInProgress(all[playlistId].types)
        );
        const ended = { ...this.ended() };
        for (const playlistId of before) {
            const ending = this.inProgress.includes(playlistId)
                ? null
                : stalkerCopyEnding(all[playlistId]?.types ?? []);
            if (ending) {
                ended[playlistId] = ending;
            }
        }
        // Its own panel tells the rest once the source is on screen, and a
        // copy that runs again has not ended.
        for (const playlistId of [routedId, ...this.inProgress]) {
            if (playlistId) {
                delete ended[playlistId];
            }
        }
        if (
            Object.keys(ended).join() !== Object.keys(this.ended()).join() ||
            Object.values(ended).join() !== Object.values(this.ended()).join()
        ) {
            this.ended.set(ended);
        }
    }

    private isEnabled(): boolean {
        return this.settings.stalkerCatalogLab?.() === true;
    }

    /** Start, continue or refresh; Stop while it runs; or remove the copy. */
    runAction(action: CatalogSyncAction = 'primary'): void {
        if (action !== 'primary' && action !== 'secondary') {
            this.runBackgroundAction(action);
            return;
        }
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

    private runBackgroundAction(
        action: Exclude<CatalogSyncAction, 'primary' | 'secondary'>
    ): void {
        if (action === 'seen') {
            if (Object.keys(this.ended()).length > 0) {
                this.ended.set({});
            }
        } else if (action === 'stop-all') {
            void this.sync()?.stopAll();
        } else if (action.do === 'stop') {
            void this.sync()?.stop(action.job);
        } else {
            void this.router.navigate(['/workspace', 'stalker', action.job]);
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
