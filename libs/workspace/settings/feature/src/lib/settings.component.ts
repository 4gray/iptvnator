import { APP_BUILD_INFO } from '@iptvnator/workspace/runtime/data-access';
import { isSettingsSaveShortcut } from './settings-save-shortcut';
import { Store } from '@ngrx/store';
import {
    PlaylistActions,
    selectPlaylistsLoadingFlag,
} from '@iptvnator/m3u-state';
import {
    Component,
    computed,
    effect,
    ElementRef,
    HostListener,
    inject,
    OnDestroy,
    OnInit,
    signal,
    ViewEncapsulation,
    ChangeDetectionStrategy,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ReactiveFormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { ActivatedRoute, Router } from '@angular/router';
import { SettingsContextService } from '@iptvnator/workspace/shell/util/settings-context';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import {
    EpgSourceReconciliationError,
    getAndroidSettingsControls,
    RuntimeCapabilitiesService,
    ServerStorageStatusService,
    SETTINGS_PROFILES_STATE,
    injectTranslationTick,
} from '@iptvnator/services';
import { VodSourceDiscoveryService } from '@iptvnator/portal/shared/data-access';
import { dialogSize } from '@iptvnator/ui/dialog/dialog-size';
import {
    ELECTRON_BRIDGE_APP_UPDATE_STATUSES,
    Language,
    StreamFormat,
} from '@iptvnator/shared/interfaces';
import { firstValueFrom, map } from 'rxjs';
import { SettingsAboutSectionComponent } from './settings-about-section.component';
import { SettingsAndroidDeviceSectionComponent } from './settings-android-device-section.component';
import { SettingsAppUpdateFacade } from './settings-app-update.facade';
import {
    sectionOfSettingsPath,
    SETTINGS_RESTART_CONTROLS,
} from './settings-change-tracking';
import { SETTINGS_DATA_SECTIONS } from './settings-data-sections';
import { SettingsDashboardSectionComponent } from './settings-dashboard-section.component';
import { SettingsEmbeddedMpvFacade } from './settings-embedded-mpv.facade';
import { SettingsEpgFacade } from './settings-epg.facade';
import { SettingsEpgSectionComponent } from './settings-epg-section.component';
import {
    SettingsFormFacade,
    SettingsRuntimeUpdateError,
} from './settings-form.facade';
import { SettingsAppearanceSectionComponent } from './settings-appearance-section.component';
import { SettingsGeneralSectionComponent } from './settings-general-section.component';
import { SETTINGS_DEFAULT_SECTION, SettingsSection } from './settings.models';
import {
    buildSettingsPlayerOptions,
    buildSettingsSectionNavItems,
    SETTINGS_COVER_SIZE_OPTIONS,
    SETTINGS_EPG_VIEW_MODE_OPTIONS,
    SETTINGS_STARTUP_BEHAVIOR_OPTIONS,
    SETTINGS_STARTUP_WINDOW_MODE_OPTIONS,
    SETTINGS_UPDATE_CHANNEL_OPTIONS,
    SETTINGS_THEME_OPTIONS,
} from './settings-options';
import { SettingsParentalLockFacade } from './settings-parental-lock.facade';
import { SettingsProfilesSectionComponent } from './settings-profiles-section.component';
import { SettingsParentalLockSectionComponent } from './settings-parental-section.component';
import { SettingsPlaybackSectionComponent } from './settings-playback-section.component';
import { SettingsRemoteControlFacade } from './settings-remote-control.facade';
import { SettingsRemoteControlSectionComponent } from './settings-remote-control-section.component';
import { SettingsSearchFacade } from './settings-search.facade';
import { SettingsSearchResultsComponent } from './settings-search-results.component';
import { SettingsTmdbSectionComponent } from './settings-tmdb-section.component';
import {
    SettingsUnsavedChangesChoice,
    SettingsUnsavedChangesDialogComponent,
} from './settings-unsaved-changes-dialog.component';
import { SettingsLeaveConfirmation } from '@iptvnator/workspace/shell/util';
import { SettingsUnloadGuardService } from './settings-unload-guard.service';
import { waitForSettingsUiFeedbackFrame } from './settings-ui-feedback';
import { settingsErrorState } from './settings-error-state';
import { SettingsBackupFacade } from './settings-backup.facade';
import { SettingsPlaylistResetFacade } from './settings-playlist-reset.facade';
import { SettingsSnackbarService } from './settings-snackbar.service';

/**
 * Thin coordinator for the settings page. The behaviour of each section lives
 * in a dedicated facade the template binds to directly; what stays here is the
 * page-level wiring: environment capabilities, the `:section` route param that
 * selects which section page renders, and the save/discard flow that spans
 * several facades.
 *
 * Routed as `/workspace/settings/:section`. Navigating between sections only
 * changes the param — the component instance (and with it the form and its
 * dirty state) survives until the user leaves settings entirely.
 */
@Component({
    templateUrl: './settings.component.html',
    styleUrls: ['./settings.component.scss'],
    host: {
        class: 'settings-page-host',
    },
    encapsulation: ViewEncapsulation.None,
    imports: [
        MatButtonModule,
        MatIconModule,
        ReactiveFormsModule,
        TranslateModule,
        SettingsAboutSectionComponent,
        SettingsAndroidDeviceSectionComponent,
        SETTINGS_DATA_SECTIONS,
        SettingsDashboardSectionComponent,
        SettingsEpgSectionComponent,
        SettingsGeneralSectionComponent,
        SettingsAppearanceSectionComponent,
        SettingsParentalLockSectionComponent,
        SettingsPlaybackSectionComponent,
        SettingsRemoteControlSectionComponent,
        SettingsSearchResultsComponent,
        SettingsProfilesSectionComponent,
        SettingsTmdbSectionComponent,
    ],
    changeDetection: ChangeDetectionStrategy.OnPush,
    providers: [
        SettingsAppUpdateFacade,
        SettingsBackupFacade,
        SettingsEmbeddedMpvFacade,
        SettingsEpgFacade,
        SettingsFormFacade,
        SettingsParentalLockFacade,
        SettingsPlaylistResetFacade,
        SettingsRemoteControlFacade,
        SettingsSearchFacade,
        SettingsSnackbarService,
        SettingsUnloadGuardService,
        settingsErrorState,
    ],
})
export class SettingsComponent
    implements OnInit, OnDestroy, SettingsLeaveConfirmation
{
    readonly appUpdate = inject(SettingsAppUpdateFacade);
    readonly backup = inject(SettingsBackupFacade);
    readonly embeddedMpv = inject(SettingsEmbeddedMpvFacade);
    readonly epg = inject(SettingsEpgFacade);
    private readonly libraryStore = inject(Store);
    readonly libraryReady = this.libraryStore.selectSignal(
        selectPlaylistsLoadingFlag
    );
    retryLibrary(): void {
        this.libraryStore.dispatch(PlaylistActions.loadPlaylists());
    }

    readonly form = inject(SettingsFormFacade);
    readonly parentalLock = inject(SettingsParentalLockFacade);
    readonly playlistReset = inject(SettingsPlaylistResetFacade);
    readonly remoteControl = inject(SettingsRemoteControlFacade);
    readonly search = inject(SettingsSearchFacade);

    protected readonly buildInfo = inject(APP_BUILD_INFO);
    private readonly settingsCtx = inject(SettingsContextService);
    private readonly settingsSnackbar = inject(SettingsSnackbarService);
    private readonly unloadGuard = inject(SettingsUnloadGuardService);
    readonly confirmLeaveWithUnsavedChanges = this.unloadGuard.confirmLeave;
    private readonly runtime = inject(RuntimeCapabilitiesService);
    private readonly vodSourceDiscovery = inject(VodSourceDiscoveryService);
    private readonly matDialog = inject(MatDialog);
    private readonly route = inject(ActivatedRoute);
    private readonly router = inject(Router);
    private readonly translate = inject(TranslateService);
    private readonly hostElement = inject(ElementRef<HTMLElement>);

    /** List with available languages as enum */
    readonly languageEnum = Language;

    /** List with allowed formats as enum */
    readonly streamFormatEnum = StreamFormat;

    /** Flag that indicates whether the app runs in electron environment */
    readonly isDesktop = this.runtime.isElectron;
    protected readonly androidSettingsControls = getAndroidSettingsControls();
    readonly isPwa = this.runtime.isPwa;
    readonly supportsDesktopFileSave = this.runtime.supportsDesktopFileSave;
    readonly supportsEpg = this.form.supportsEpg;
    readonly supportsManagedExternalPlayers =
        this.runtime.supportsManagedExternalPlayers;
    readonly supportsExternalPlayerPathSettings =
        this.runtime.supportsExternalPlayerPathSettings;
    readonly supportsVodMultiSource = this.vodSourceDiscovery.isAvailable;
    readonly supportsRemoteControl = this.runtime.supportsRemoteControl;
    readonly supportsServerStorage = inject(
        ServerStorageStatusService
    ).isActive();
    readonly supportsStartupWindowMode = this.runtime.supportsStartupWindowMode;
    readonly supportsPortalConnectivityGuard =
        this.runtime.supportsPortalConnectivityGuard;

    /** Settings form object */
    readonly settingsForm = this.form.form;

    /** Set once the form is hydrated, so form-dependent rows can render. */
    private readonly formReady = signal(false);

    /** Player options */
    readonly players = computed(() =>
        buildSettingsPlayerOptions({
            supportsEmbeddedMpv: this.embeddedMpv.supported(),
            supportsManagedExternalPlayers: this.supportsManagedExternalPlayers,
        })
    );

    /** Git commit the app was built from (CI builds only) */

    /** Staged leaf values that differ from the saved settings */
    readonly changeCount = computed(() => this.form.changedPaths().length);

    /** Save bar text: a count once something actually differs */
    readonly unsavedMessageKey = computed(() => {
        const count = this.changeCount();
        if (count === 1) return 'SETTINGS.UNSAVED_CHANGES_ONE';
        return count > 1
            ? 'SETTINGS.UNSAVED_CHANGES_COUNT'
            : 'SETTINGS.UNSAVED_CHANGES';
    });

    /** Re-reads translated text after a language switch */
    private readonly languageTick = injectTranslationTick();

    /** Rows whose saved change waits for a restart, as one readable list */
    readonly restartPendingLabels = computed(() => {
        this.languageTick();
        return this.form
            .restartPendingControls()
            .map((control) =>
                this.translate.instant(SETTINGS_RESTART_CONTROLS[control])
            )
            .join(', ');
    });

    /** The Save button advertises the platform's save chord */
    readonly saveShortcutLabel = /mac|iphone|ipad/i.test(
        navigator.platform || navigator.userAgent
    )
        ? '⌘S'
        : 'Ctrl+S';

    readonly themeOptions = SETTINGS_THEME_OPTIONS;
    readonly coverSizeOptions = SETTINGS_COVER_SIZE_OPTIONS;
    readonly startupBehaviorOptions = SETTINGS_STARTUP_BEHAVIOR_OPTIONS;
    readonly startupWindowModeOptions = SETTINGS_STARTUP_WINDOW_MODE_OPTIONS;
    readonly updateChannelOptions = SETTINGS_UPDATE_CHANNEL_OPTIONS;
    readonly epgViewModeOptions = SETTINGS_EPG_VIEW_MODE_OPTIONS;

    readonly profilesState = inject(SETTINGS_PROFILES_STATE);
    readonly sectionNavItems = computed<SettingsSection[]>(() =>
        buildSettingsSectionNavItems({
            supportsEpg: this.form.supportsEpgDisplay,
            supportsRemoteControl: this.supportsRemoteControl,
            supportsServerStorage: this.supportsServerStorage,
            supportsAndroidSettings: !!this.androidSettingsControls,
            supportsProfiles: this.profilesState() !== 'unsupported',
            supportsStorageUsage: this.runtime.supportsStorageUsage,
        })
    );
    get sectionNav(): SettingsSection[] {
        return this.sectionNavItems().filter((section) => section.visible);
    }

    private readonly sectionParam = toSignal(
        this.route.paramMap.pipe(map((params) => params.get('section'))),
        { initialValue: null }
    );

    /**
     * Section page currently rendered. Unknown or capability-gated params
     * fall back to the default section while the redirect effect below
     * rewrites the URL to match.
     */
    readonly activeSection = computed(() => {
        const section = this.sectionParam();
        return section && this.isNavigableSection(section)
            ? section
            : SETTINGS_DEFAULT_SECTION;
    });

    constructor() {
        // A stale or hand-typed URL (`/settings/epg` in a runtime without
        // EPG support, `/settings/nonsense`) must not leave the address bar
        // lying about what is on screen.
        effect(() => {
            // Sections that appear later (Profiles) join the navigation.
            if (this.formReady()) this.settingsCtx.setSections(this.sectionNav);
            const section = this.sectionParam();
            if (section && !this.isNavigableSection(section)) {
                void this.router.navigate(
                    ['/workspace/settings', SETTINGS_DEFAULT_SECTION],
                    { replaceUrl: true }
                );
            }
        });

        // Section pages share one scroll container (`main.workspace-content`);
        // without this, opening a long section, scrolling, and switching to a
        // short one strands the viewport past the new page's content. Instant
        // on purpose — this is navigation, not an animated transition.
        effect(() => {
            this.activeSection();
            this.search.isSearching();
            this.hostElement.nativeElement
                .closest('main.workspace-content')
                ?.scrollTo({ top: 0 });
        });

        this.search.bindReveal({
            activeSection: this.activeSection,
            ready: this.formReady.asReadonly(),
        });

        // The navigation marks pages with staged edits and shows the
        // installed version (with an update badge) beside About.
        effect(() => {
            const sections = new Set<string>();
            for (const path of this.form.changedPaths()) {
                const section = sectionOfSettingsPath(path);
                if (section) sections.add(section);
            }
            this.settingsCtx.setDirtySections(sections);
        });
        // The saved engine choice may not be what the app runs (frame-copy
        // was not usable at launch, or an env override decided): the restart
        // notice compares against the running engine. Where frame-copy is
        // not available at all both values run native-view, so the control
        // leaves the notice (clearing a saved compatibility mode there).
        effect(() => {
            const mpv = this.embeddedMpv;
            if (!mpv.support()) return;
            const running = mpv.frameCopyAvailable()
                ? !mpv.frameCopyActive()
                : undefined;
            this.form.setRunningValue('embeddedMpvNativeView', running);
        });
        effect(() => {
            const status = this.appUpdate.status()?.status;
            this.settingsCtx.setVersion(this.appUpdate.version() || null);
            this.settingsCtx.setUpdateAvailable(
                status === ELECTRON_BRIDGE_APP_UPDATE_STATUSES.Available ||
                    status === ELECTRON_BRIDGE_APP_UPDATE_STATUSES.Downloaded
            );
        });
    }

    /**
     * Cmd/Ctrl+S saves the staged edits. The browser's own save-page dialog
     * is suppressed on every settings page, also while nothing is staged.
     * While the page is inert (the phone drawer is open over it) or an
     * overlay with a backdrop is up (the unsaved-changes dialog, a select
     * panel), the chord belongs to that surface, not to the obscured form:
     * saving under the leave dialog would make its Discard keep the edits.
     */
    @HostListener('document:keydown', ['$event'])
    onSaveShortcut(event: KeyboardEvent): void {
        const host = this.hostElement.nativeElement;
        if (!isSettingsSaveShortcut(event, host)) return;
        event.preventDefault();
        if (!this.settingsForm.pristine && this.settingsForm.valid) {
            this.onSubmit();
        }
    }

    /**
     * Reads the config object from the browsers
     * storage (indexed db)
     */
    async ngOnInit(): Promise<void> {
        // The router guard only covers in-app navigation; this protects the
        // same edits against window close, app quit, and page reload.
        this.unloadGuard.activate({
            form: this.settingsForm,
            confirmClose: () => this.confirmSettingsExit(),
        });

        // Wait for settings to load before setting the form
        await this.form.loadSettings();
        this.form.hydrateFromStore();
        this.form.bindDashboardControlsEnabledState();
        this.formReady.set(true);
        void this.embeddedMpv.load();
        if (!this.buildInfo.serviceWorkerEnabled())
            this.appUpdate.checkAppVersion();
        this.appUpdate.init();
        void this.remoteControl.fetchLocalIpAddresses();
    }

    ngOnDestroy(): void {
        this.appUpdate.dispose();
        this.settingsCtx.reset();
    }

    /** Switches section page in place, like the sidebar links do */
    openSection(sectionId: string): void {
        void this.router.navigate(['/workspace/settings', sectionId], {
            replaceUrl: true,
        });
    }

    /** Picks a recording folder in the desktop shell and stages it in the form */
    async selectRecordingFolder(): Promise<void> {
        const folder = await this.embeddedMpv.selectRecordingFolder();

        if (folder) {
            this.form.setRecordingFolder(folder);
        }
    }

    /**
     * Triggers on form submit and saves the config object to
     * the indexed db store
     */
    onSubmit(): void {
        void this.persistSettings();
    }

    /**
     * Exit gate for `settingsUnsavedChangesGuard`: silently allows leaving
     * while the form is pristine, otherwise lets the user save, discard, or
     * stay. A failed save keeps the user in settings — navigating away on a
     * write that did not land would silently lose the edits the dialog just
     * promised to keep.
     */
    private async confirmSettingsExit(): Promise<boolean> {
        if (this.settingsForm.pristine) return true;

        const choice = await firstValueFrom(
            this.matDialog
                .open<
                    SettingsUnsavedChangesDialogComponent,
                    { canSave: boolean },
                    SettingsUnsavedChangesChoice
                >(SettingsUnsavedChangesDialogComponent, {
                    ...dialogSize('sm'),
                    data: { canSave: this.settingsForm.valid },
                })
                .afterClosed()
        );

        if (choice === 'save') {
            return this.persistSettings();
        }

        if (choice === 'discard') {
            // Also reverts the live theme preview — leaving must not keep a
            // theme the store never saved.
            this.discardChanges();
            return true;
        }

        return false;
    }

    /** @returns whether saved/applied settings include every current edit */
    private async persistSettings(): Promise<boolean> {
        try {
            await this.form.save(() => this.applyChangedSettings());
            return this.settingsForm.pristine;
        } catch (error) {
            if (error instanceof SettingsRuntimeUpdateError) {
                this.settingsSnackbar.runtimeUpdateFailure(error.message);
                return false;
            }
            if (error instanceof EpgSourceReconciliationError) {
                this.settingsSnackbar.error('SETTINGS.EPG_DATA_CLEAR_FAILED');
                return false;
            }
            // A failed storage write still patches the in-memory store. Keep
            // edits available for retry and explain they will not survive restart.
            this.settingsSnackbar.storageFailure('save');
            return false;
        }
    }

    /**
     * Throws away every staged form edit and returns to the persisted
     * settings. `applySavedSettings` also reverts the live theme preview
     * (`selectTheme` applies immediately) and marks the form pristine, which
     * hides the unsaved-changes bar.
     */
    discardChanges(): void {
        this.form.hydrateFromStore();
        this.form.applySavedSettings();
    }

    /**
     * Applies the changed settings to the app
     */
    applyChangedSettings(): void {
        this.form.applySavedSettings();
        this.epg.fetchConfiguredEpg();
        this.settingsSnackbar.success('SETTINGS.SETTINGS_SAVED');
    }

    async exportData(): Promise<void> {
        if (this.playlistReset.isRemovingAllPlaylists()) return;
        await this.backup.exportData(waitForSettingsUiFeedbackFrame);
    }

    importData(): void {
        if (this.playlistReset.isRemovingAllPlaylists()) return;
        this.backup.importData(() => this.form.syncWithStore());
    }

    removeAll(): void {
        if (this.backup.isBusy()) return;
        this.playlistReset.confirmAndRemoveAll(waitForSettingsUiFeedbackFrame);
    }

    private isNavigableSection(sectionId: string): boolean {
        return this.sectionNav.some((section) => section.id === sectionId);
    }
}
