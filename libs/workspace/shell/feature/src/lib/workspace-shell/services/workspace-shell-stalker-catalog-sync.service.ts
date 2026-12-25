import {
    computed,
    DestroyRef,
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
import type {
    StalkerCatalogChecksService,
    StalkerCatalogSyncService,
} from '@iptvnator/portal/stalker/data-access';
import { ParentalLockService, SettingsStore } from '@iptvnator/services';
import { injectTranslationTick } from '@iptvnator/services/translation-tick';
import { STALKER_CATALOG_NEW_CATEGORY_ID } from '@iptvnator/shared/interfaces';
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
    currentStalkerCheckResult,
    newTitlesListSection,
    newTitlesSection,
    withStalkerCatalogCheck,
} from './helpers/workspace-shell-stalker-catalog-checks';
import {
    buildStalkerCatalogSyncView,
    stalkerCatalogSyncPrimaryAction,
} from './helpers/workspace-shell-stalker-catalog-sync';
import { WorkspaceShellRouteStateService } from './workspace-shell-route-state.service';

/** The key `StalkerCatalogFacadeService` keeps the catalog order under. */
const STALKER_SORT_STORAGE_KEY = 'stalker-category-sort-mode';
const FIRST_CHECK_DELAY_MS = 60_000;
const CHECK_EVERY_MS = 30 * 60_000;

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
    private readonly parentalLock = inject(ParentalLockService);
    private readonly translate = inject(TranslateService);
    private readonly languageTick = injectTranslationTick();
    private readonly router = inject(Router);
    private readonly sync = signal<StalkerCatalogSyncService | null>(null);
    private readonly checks = signal<StalkerCatalogChecksService | null>(null);
    private newestFirst: (() => void) | null = null;
    private rereadList: (() => void) | null = null;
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
        const input = {
            types: snapshot.types,
            activeType: snapshot.activeType,
            sourceTitle: playlist.title ?? '',
            formatTime: this.formatTime,
            translate: this.translateText,
            formatNumber: this.formatNumber,
        };
        const view = buildStalkerCatalogSyncView(input);
        const checks = this.checks();
        return checks
            ? withStalkerCatalogCheck(view, {
                  ...input,
                  record: checks.all()[playlist._id] ?? { intervalDays: 0 },
                  isChecking: checks.checking().includes(playlist._id),
              })
            : view;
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
                    doneDetail:
                        this.newTitlesText(playlistId, snapshot.types) ??
                        undefined,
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
        // The schedule: a first look once the app has settled, then a look
        // every half hour while it stays open.
        const look = () => void this.runDueChecks().catch(() => undefined);
        const first = setTimeout(look, FIRST_CHECK_DELAY_MS);
        const later = setInterval(look, CHECK_EVERY_MS);
        inject(DestroyRef).onDestroy(() => {
            clearTimeout(first);
            clearInterval(later);
        });
        effect(() => {
            const all = this.sync()?.all() ?? {};
            this.checks()?.all();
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
            // A check that found nothing new is not worth a mark.
            if (
                ending === 'trouble' ||
                (ending && this.newTitlesText(playlistId, []) !== null)
            ) {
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

    /**
     * What the last check added: `undefined` for a copy that was never
     * checked, `null` for a check that found nothing.
     */
    private newTitlesText(
        playlistId: string,
        types: Parameters<typeof currentStalkerCheckResult>[1]
    ): string | null | undefined {
        const record = this.checks()?.all()[playlistId];
        const last = record ? currentStalkerCheckResult(record, types) : null;
        if (!last) {
            return undefined;
        }
        const added = (last.added.vod ?? 0) + (last.added.series ?? 0);
        return added > 0
            ? this.translateText('WORKSPACE.SHELL.CATALOG_SYNC_NEW_TITLES', {
                  count: this.formatNumber(added),
              })
            : null;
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
        const routedId = this.playlist()?._id;
        if (action === 'seen') {
            if (Object.keys(this.ended()).length > 0) {
                this.ended.set({});
            }
            if (routedId) {
                this.checks()?.markSeen(routedId);
            }
        } else if (action === 'dismiss-result') {
            if (routedId) {
                this.checks()?.dismiss(routedId);
            }
        } else if (action === 'stop-all') {
            void this.sync()?.stopAll();
        } else if (action === 'show-new') {
            void this.showNew(routedId);
        } else if ('schedule' in action) {
            if (routedId) {
                this.checks()?.setInterval(routedId, Number(action.schedule));
            }
        } else if (action.do === 'stop') {
            void this.sync()?.stop(action.job);
        } else {
            void this.router.navigate(['/workspace', 'stalker', action.job]);
        }
    }

    /**
     * Opens the "New" row of the section with more new titles the user may
     * see, else the routed section page sorted newest first.
     */
    private async showNew(routedId: string | undefined): Promise<void> {
        const record = routedId && this.checks()?.record(routedId);
        const playlist = this.playlist();
        const { resolveStalkerWithheldCategoryIds } =
            await import('./portal-stores/stalker-catalog-sync-loader');
        const withNew = newTitlesListSection(this.catalogTypes(), (type) =>
            resolveStalkerWithheldCategoryIds(
                this.parentalLock,
                routedId,
                type,
                playlist?.hiddenStalkerCategories?.[type]
            )
        );
        // The list may already be on screen: the navigation then changes
        // nothing and it still shows what it read before the check. It is
        // read again either way.
        if (routedId && withNew) {
            void this.router
                .navigate([
                    '/workspace',
                    'stalker',
                    routedId,
                    withNew,
                    STALKER_CATALOG_NEW_CATEGORY_ID,
                ])
                .then(() => this.rereadList?.());
        } else if (record) {
            // New titles lead only a list that is sorted by date: the
            // catalog page restores this saved order when it opens.
            localStorage.setItem(STALKER_SORT_STORAGE_KEY, 'date-desc');
            this.newestFirst?.();
            void this.router
                .navigate([
                    '/workspace',
                    'stalker',
                    routedId,
                    newTitlesSection(record),
                ])
                .then(() => this.rereadList?.());
        }
    }

    /** Loads the crawl on first use and reads the source's stored state. */
    private async open(
        playlist: NonNullable<ReturnType<typeof this.playlist>>
    ): Promise<void> {
        const sync = await this.load();
        // The setting may have been switched off while the crawl was loading
        // or while the stored state is read: nothing may resume then.
        await sync.open(playlist, () => this.isEnabled());
    }

    private async load(): Promise<StalkerCatalogSyncService> {
        let sync = this.sync();
        if (!sync) {
            const loaded =
                await import('./portal-stores/stalker-catalog-sync-loader');
            sync = this.injector.get(loaded.StalkerCatalogSyncService);
            this.checks.set(
                this.injector.get(loaded.StalkerCatalogChecksService)
            );
            const store = this.injector.get(loaded.StalkerStore);
            this.newestFirst = () => store.setContentSortMode('date-desc');
            this.rereadList = () => store.reloadContent();
            this.sync.set(sync);
        }
        return sync;
    }

    /** Refreshes the copies whose schedule is due, one after another. */
    private async runDueChecks(): Promise<void> {
        if (
            !this.isEnabled() ||
            typeof window.electron?.dbSaveStalkerCatalogPage !== 'function'
        ) {
            return;
        }
        const sync = await this.load();
        const checks = this.checks();
        const { runDueStalkerCatalogChecks } =
            await import('./portal-stores/stalker-catalog-sync-loader');
        if (checks && this.isEnabled()) {
            await runDueStalkerCatalogChecks(
                sync,
                checks,
                this.routeState
                    .playlists()
                    .filter((playlist) => !!playlist.macAddress),
                () => this.isEnabled()
            );
        }
    }
}
