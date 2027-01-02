import { startAppMenuActions } from './services/app-menu-actions';
import {
    Component,
    effect,
    inject,
    Injector,
    OnInit,
    signal,
    ChangeDetectionStrategy,
} from '@angular/core';
import { Router, RouterOutlet } from '@angular/router';
import { Actions, ofType } from '@ngrx/effects';
import { watchState } from '@ngrx/signals';
import { Store } from '@ngrx/store';
import { TranslateService } from '@ngx-translate/core';
import {
    WorkspaceShellContextDrawerService,
    WORKSPACE_SHELL_ACTIONS,
} from '@iptvnator/workspace/shell/util';
import { EpgProgressPanelComponent } from '@iptvnator/ui/epg/progress-panel';
// File-level entry: the @iptvnator/ui/components barrel would put the whole
// library (channel lists, EPG, forms, date-fns) on the initial path.
import { WindowControlsComponent } from '@iptvnator/ui/components/window-controls';
import { PlaylistActions, selectAllPlaylistsMeta } from '@iptvnator/m3u-state';
import { take } from 'rxjs';
import {
    ParentalLockService,
    RuntimeCapabilitiesService,
    SettingsStore,
    EpgSourceSettingsService,
} from '@iptvnator/services';
import {
    Language,
    Settings,
    STORE_KEY,
    Theme,
    normalizeAppLanguage,
} from '@iptvnator/shared/interfaces';
import { AppDateLocaleService } from '@iptvnator/workspace/runtime/data-access';
import { SettingsService } from '@iptvnator/workspace/runtime/data-access';
import { ParentalLockEnforcementService } from './services/parental-lock-enforcement.service';
import { PlaybackKeepAwakeService } from './services/playback-keep-awake.service';
import { PlaylistOpenRequestService } from './services/playlist-open-request.service';
import { AppUpdateNotificationPanelComponent } from './app-update-notification-panel.component';
import { WhatsNewPanelComponent } from './whats-new/whats-new-panel.component';
import { AppStartupStatusComponent } from './app-startup-status.component';
import { syncDocumentLanguage } from './services/document-language';
import { SourceSyncStatusComponent } from './source-sync-status.component';
import { createLogger } from '@iptvnator/shared/logging';

const logger = createLogger('App');

@Component({
    selector: 'app-root',
    templateUrl: './app.component.html',
    styles: `
        :host {
            display: flex;
            flex-direction: column;
            height: 100%;
        }
        .app-viewport {
            flex: 1;
            min-height: 0;
            overflow: auto;
        }
        .app-route {
            height: 100%;
        }
    `,
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [
        AppStartupStatusComponent,
        AppUpdateNotificationPanelComponent,
        EpgProgressPanelComponent,
        RouterOutlet,
        WindowControlsComponent,
        SourceSyncStatusComponent,
        WhatsNewPanelComponent,
    ],
})
export class AppComponent implements OnInit {
    readonly routeReady = signal(false);
    get mountWindowControls() {
        return (
            this.runtime.usesCustomWindowControls &&
            !this.settingsStore.hideWindowControls?.()
        );
    }
    private actions$ = inject(Actions);
    private readonly dateLocales = inject(AppDateLocaleService);
    private router = inject(Router);
    private store = inject(Store);
    private translate = inject(TranslateService);
    private settingsService = inject(SettingsService);
    private settingsStore = inject(SettingsStore);
    private readonly epgSources = inject(EpgSourceSettingsService);
    private playbackKeepAwake = inject(PlaybackKeepAwakeService);
    private readonly parentalLock = inject(ParentalLockService);
    private readonly parentalLockEnforcement = inject(
        ParentalLockEnforcementService
    );
    private playlistOpenRequests = inject(PlaylistOpenRequestService);
    private runtime = inject(RuntimeCapabilitiesService);
    private readonly injector = inject(Injector);
    private readonly workspaceShellActions = inject(WORKSPACE_SHELL_ACTIONS);
    private readonly contextDrawer = inject(WorkspaceShellContextDrawerService);

    /** Default language as fallback */
    private readonly DEFAULT_LANG = Language.ENGLISH;

    constructor() {
        startAppMenuActions();
        syncDocumentLanguage();

        document.documentElement.classList.toggle(
            'electron',
            this.runtime.isElectron
        );

        // Playlist files the OS asked us to open (command line argument, file
        // association, macOS `open-file`) are resolved in the main process and
        // queued there until the renderer subscribes. Start listening as early
        // as possible so a first-launch file is not delayed behind app init.
        this.playlistOpenRequests.start();

        // Keep the display awake while a built-in player is playing video
        // (Electron powerSaveBlocker / PWA Screen Wake Lock, issue #1095).
        this.playbackKeepAwake.start();

        // Opt-in navigation with a TV remote. None of its code is in the
        // start-up bundle; it does nothing while switched off.
        if (this.runtime.supportsCouchMode) {
            void import('./couch-mode/couch-mode-start').then((m) =>
                m.startCouchMode(this.injector)
            );
        }

        // Parental lock: load the PIN hash and lock store, then keep the
        // in-memory catalogs in step with lock/unlock (issue #285).
        void this.parentalLock.initialize();
        this.parentalLockEnforcement.start();

        effect(() => {
            const size = this.settingsStore.coverSize?.() ?? 'medium';
            document.documentElement.dataset.coverSize = size;
        });

        // Mount with the first render, but keep the strip and its space hidden
        // until the read settles. Updating the body synchronously avoids a
        // second Angular render for the default (visible) preference.
        if (this.runtime.usesCustomWindowControls) {
            watchState(this.settingsStore, () => {
                document.body.classList.toggle(
                    'frameless-platform',
                    this.settingsStore.showWindowControls()
                );
            });
        }

        if (this.runtime.isElectron) {
            document.addEventListener('keydown', (event) => {
                if (event.ctrlKey || event.metaKey) {
                    // While the phone context drawer is modal, workspace
                    // shortcuts must not navigate away behind it — same gate
                    // as Ctrl/Cmd+F, Ctrl/Cmd+K, and the shortcuts dialog.
                    if (this.contextDrawer.isOpen()) {
                        return;
                    }
                    if (event.key === 'r') {
                        event.preventDefault();
                        this.workspaceShellActions.openGlobalRecent();
                    }
                }
            });
        }
    }

    ngOnInit() {
        this.triggerAutoUpdatePlaylists();
        this.store.dispatch(PlaylistActions.loadPlaylists());
        this.translate.setDefaultLang(this.DEFAULT_LANG);

        this.initSettings();
    }

    /**
     * Reads the settings object from local storage and initializes the
     * application based on them
     */
    initSettings(): void {
        this.settingsService
            .getValueFromLocalStorage<Settings>(STORE_KEY.Settings)
            .subscribe((settings: Settings) => {
                if (settings && Object.keys(settings).length > 0) {
                    // No need to send settings to Electron on init
                    // Settings are stored in IndexedDB and loaded by the settings store
                    // Only specific Electron settings (MPV/VLC paths) are sent when changed in settings component

                    const resolvedLang = normalizeAppLanguage(
                        settings.language
                    );
                    // The switch re-renders every date with the new locale;
                    // its data is a lazy chunk that must be registered first.
                    void this.dateLocales.use(resolvedLang);
                    if (this.runtime.supportsEpgImport)
                        void this.fetchStaleEpgData();

                    // System resolves through the saved pair.
                    this.settingsService.changeSystemThemes(
                        settings.systemLightTheme,
                        settings.systemDarkTheme
                    );
                    if (settings.theme) {
                        this.settingsService.changeTheme(settings.theme);
                    } else {
                        this.detectDarkMode();
                    }
                    void this.settingsService.changeThemeAccent(
                        settings.themeAccent
                    );
                } else {
                    this.detectDarkMode();
                }
            });
    }

    /**
     * Applies the operating system color scheme when no explicit theme is set
     */
    detectDarkMode(): void {
        this.settingsService.changeTheme(Theme.SystemTheme);
    }

    /**
     * Navigate to the specified route
     * @param route route to navigate to
     */
    navigateToRoute(route: string) {
        this.router.navigateByUrl(route);
    }

    private async fetchStaleEpgData(): Promise<void> {
        await this.settingsStore.loadSettings();
        const urls = this.settingsStore.epgUrl();
        if (!urls.length) return;

        const revision = this.epgSources.revision();
        const { refreshStartupEpg } =
            await import('./services/startup-epg-refresh');
        await refreshStartupEpg(this.injector, urls, revision);
    }

    /**
     * Triggers auto-update for playlists that have autoRefresh enabled
     */
    private triggerAutoUpdatePlaylists(): void {
        this.actions$
            .pipe(
                ofType(PlaylistActions.loadPlaylistsSuccess),
                take(1) // Only trigger once on app startup
            )
            .subscribe(() => {
                const playlists = this.store.selectSignal(
                    selectAllPlaylistsMeta
                )();
                if (
                    !playlists.some((playlist) => playlist.autoRefresh === true)
                )
                    return;
                void import('./services/startup-playlist-refresh')
                    .then(({ refreshStartupPlaylists }) =>
                        refreshStartupPlaylists(this.injector, playlists)
                    )
                    .catch((error: unknown) =>
                        logger.error(
                            'Could not refresh sources on startup.',
                            error
                        )
                    );
            });
    }
}
