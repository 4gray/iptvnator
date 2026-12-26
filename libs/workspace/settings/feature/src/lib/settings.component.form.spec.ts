import { signal } from '@angular/core';
import { FormArray, FormControl } from '@angular/forms';
import { LazySnackBar } from '@iptvnator/services/lazy-snack-bar';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { EpgRuntimeBridgeService } from '@iptvnator/epg/data-access';
import {
    Language,
    StartupBehavior,
    Theme,
    VideoPlayer,
} from '@iptvnator/shared/interfaces';
import { TranslateService } from '@ngx-translate/core';
import { SettingsContextService } from '@iptvnator/workspace/shell/util/settings-context';
import {
    SettingsStore,
    SettingsService,
} from '@iptvnator/workspace/runtime/data-access';
import { AppDateLocaleService } from '@iptvnator/workspace/runtime/data-access';
import { COUCH_MODE_CLASS } from '@iptvnator/shared/interfaces';
import { SettingsComponent } from './settings.component';
import {
    configureSettingsComponentTestBed,
    createElectronStub,
    createEpgBridgeStub,
    DEFAULT_DASHBOARD_RAILS,
    DEFAULT_SETTINGS,
    LazySnackBarStub,
    MockSettingsStore,
    setSettingsSection,
    stubSettingsSideEffects,
} from './test-stubs/settings-test-harness.stub';

const SUCCESS_TOAST = expect.objectContaining({
    politeness: 'polite',
    panelClass: expect.arrayContaining(['app-notification--success']),
});

/**
 * Everything the rendered settings form does: hydration from the store, the
 * section outputs that write straight through, and the submit path.
 */
describe('SettingsComponent form', () => {
    let component: SettingsComponent;
    let fixture: ComponentFixture<SettingsComponent>;
    let settingsStore: MockSettingsStore;
    let translate: TranslateService;
    let snackBar: LazySnackBarStub;
    let epgBridge: Partial<EpgRuntimeBridgeService>;
    const originalElectron = window.electron;

    beforeEach(async () => {
        epgBridge = createEpgBridgeStub();
        await configureSettingsComponentTestBed(epgBridge);
    });

    beforeEach(() => {
        window.electron = createElectronStub();

        fixture = TestBed.createComponent(SettingsComponent);
        settingsStore = TestBed.inject(
            SettingsStore
        ) as unknown as MockSettingsStore;
        translate = TestBed.inject(TranslateService);
        snackBar = TestBed.inject(LazySnackBar) as unknown as LazySnackBarStub;

        component = fixture.componentInstance;
        stubSettingsSideEffects(component);
        fixture.detectChanges();
    });

    afterEach(() => {
        window.electron = originalElectron;
        document.documentElement.classList.remove(COUCH_MODE_CLASS);
    });

    it.each([
        'CREAM_THEME',
        'MOCHA_THEME',
        'NIGHT_OWL_THEME',
        'BLACK_OLED_THEME',
        'HIGH_CONTRAST_THEME',
    ])(
        'previews %s from the palette picker and restores the saved theme on Discard',
        (value) => {
            setSettingsSection('appearance');
            fixture.detectChanges();
            const service = TestBed.inject(SettingsService);
            const changeTheme = vi.spyOn(service, 'changeTheme');
            const saved = component.settingsForm.value.theme;
            const option = (fixture.nativeElement as HTMLElement).querySelector(
                `[data-test-id="${value}"]`
            ) as HTMLButtonElement;
            expect(option).not.toBeNull();
            expect(option.querySelector('[data-theme-preview]')).not.toBeNull();
            option.click();
            fixture.detectChanges();
            expect(component.settingsForm.value.theme).toBe(value);
            expect(changeTheme).toHaveBeenLastCalledWith(value);
            expect(option.getAttribute('aria-checked')).toBe('true');
            expect(settingsStore.updateSettings).not.toHaveBeenCalled();
            component.discardChanges();
            fixture.detectChanges();
            expect(component.settingsForm.value.theme).toBe(saved);
            expect(changeTheme).toHaveBeenLastCalledWith(saved);
        }
    );

    it('previews an accent from the swatches and restores the saved one on Discard', () => {
        setSettingsSection('appearance');
        fixture.detectChanges();
        const service = TestBed.inject(SettingsService);
        const changeThemeAccent = vi.spyOn(service, 'changeThemeAccent');
        const root = fixture.nativeElement as HTMLElement;
        const themeSwatch = root.querySelector(
            '[data-test-id="theme-accent-theme"]'
        ) as HTMLButtonElement;
        const magenta = root.querySelector(
            '[data-test-id="theme-accent-magenta"]'
        ) as HTMLButtonElement;
        expect(themeSwatch.getAttribute('aria-checked')).toBe('true');
        // The theme's own colour comes from its preview palette.
        expect(
            themeSwatch.querySelector('[data-theme-preview="light"]')
        ).not.toBeNull();

        magenta.click();
        fixture.detectChanges();
        expect(component.settingsForm.value.themeAccent).toBe('magenta');
        expect(changeThemeAccent).toHaveBeenLastCalledWith('magenta');
        expect(magenta.getAttribute('aria-checked')).toBe('true');
        expect(component.settingsForm.dirty).toBe(true);
        expect(settingsStore.updateSettings).not.toHaveBeenCalled();

        component.discardChanges();
        fixture.detectChanges();
        expect(component.settingsForm.value.themeAccent).toBeNull();
        expect(changeThemeAccent).toHaveBeenLastCalledWith(null);
        expect(themeSwatch.getAttribute('aria-checked')).toBe('true');
    });

    it('keeps the staged appearance and its preview through a backup import', () => {
        const service = TestBed.inject(SettingsService);
        const changeThemeAccent = vi.spyOn(service, 'changeThemeAccent');
        const changeSystemThemes = vi.spyOn(service, 'changeSystemThemes');
        const changeTheme = vi.spyOn(service, 'changeTheme');
        vi.spyOn(component.backup, 'importData').mockImplementation(
            (onImported) => onImported()
        );

        component.form.selectThemeAccent('magenta');
        component.form.selectSystemTheme('light', Theme.CreamTheme);
        component.form.selectTheme(Theme.DarkTheme);
        expect(component.settingsForm.dirty).toBe(true);

        component.importData();

        expect(component.settingsForm.dirty).toBe(true);
        expect(component.settingsForm.getRawValue()).toMatchObject({
            theme: Theme.DarkTheme,
            themeAccent: 'magenta',
            systemLightTheme: Theme.CreamTheme,
        });
        expect(settingsStore.updateSettings).not.toHaveBeenCalled();
        expect(changeThemeAccent).toHaveBeenLastCalledWith('magenta');
        expect(changeSystemThemes).toHaveBeenLastCalledWith(
            Theme.CreamTheme,
            Theme.DarkTheme
        );
        expect(changeTheme).toHaveBeenLastCalledWith(Theme.DarkTheme);
    });

    it('stages the System pair, previews it and restores it on Discard', () => {
        setSettingsSection('appearance');
        fixture.detectChanges();
        const service = TestBed.inject(SettingsService);
        const changeSystemThemes = vi.spyOn(service, 'changeSystemThemes');
        const root = fixture.nativeElement as HTMLElement;
        expect(component.settingsForm.value.theme).toBe(Theme.SystemTheme);

        const openPair = (mode: 'light' | 'dark') => {
            (
                root.querySelector(
                    `[data-test-id="system-${mode}-theme"] .mat-mdc-select-trigger`
                ) as HTMLElement
            ).click();
            fixture.detectChanges();
            return [
                ...document.querySelectorAll<HTMLElement>(
                    `mat-option[data-test-id^="system-${mode}-"]`
                ),
            ];
        };
        // Only dark presets can be the dark choice.
        expect(
            openPair('dark').map((option) => option.dataset['testId'])
        ).toEqual([
            'system-dark-dark',
            'system-dark-mocha',
            'system-dark-night-owl',
            'system-dark-catppuccin-mocha',
            'system-dark-catppuccin-macchiato',
            'system-dark-catppuccin-frappe',
            'system-dark-tokyo-night',
            'system-dark-tokyo-night-storm',
            'system-dark-dracula',
            'system-dark-nord',
            'system-dark-gruvbox-dark',
            'system-dark-rose-pine',
            'system-dark-rose-pine-moon',
            'system-dark-monokai',
            'system-dark-everforest',
            'system-dark-kanagawa',
            'system-dark-black-oled',
            'system-dark-high-contrast',
        ]);
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
        fixture.detectChanges();

        openPair('light')
            .find((option) => option.dataset['testId'] === 'system-light-cream')
            ?.click();
        fixture.detectChanges();
        expect(component.settingsForm.value.systemLightTheme).toBe(
            Theme.CreamTheme
        );
        expect(changeSystemThemes).toHaveBeenLastCalledWith(
            Theme.CreamTheme,
            Theme.DarkTheme
        );
        expect(settingsStore.updateSettings).not.toHaveBeenCalled();

        component.discardChanges();
        fixture.detectChanges();
        expect(component.settingsForm.value.systemLightTheme).toBe(
            Theme.LightTheme
        );
        expect(changeSystemThemes).toHaveBeenLastCalledWith(
            Theme.LightTheme,
            Theme.DarkTheme
        );
    });

    it('moves from System, the first theme option, to the first light preset', () => {
        setSettingsSection('appearance');
        fixture.detectChanges();
        const root = fixture.nativeElement as HTMLElement;
        root.querySelector(
            `[data-test-id="${Theme.SystemTheme}"]`
        )?.dispatchEvent(
            new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })
        );
        fixture.detectChanges();

        expect(component.settingsForm.value.theme).toBe(Theme.LightTheme);
        expect(component.settingsForm.value.systemLightTheme).toBe(
            Theme.LightTheme
        );
    });

    it('hides the System pair while an explicit theme is selected', () => {
        setSettingsSection('appearance');
        fixture.detectChanges();
        component.form.selectTheme(Theme.MochaTheme);
        fixture.detectChanges();

        expect(
            (fixture.nativeElement as HTMLElement).querySelector('.system-pair')
        ).toBeNull();
    });

    it('updates the saved key in the open form without saving an unrelated draft', async () => {
        await fixture.whenStable();
        const form = component.settingsForm;
        form.controls.showCaptions.setValue(!form.controls.showCaptions.value);
        form.markAsDirty();
        settingsStore._setSettings({
            ...DEFAULT_SETTINGS,
            tmdb: { enabled: false, apiKey: 'synthetic-received-key' },
        });

        component.form.applyTransferredTmdbKey();

        expect(form.controls.tmdb.controls.apiKey.value).toBe(
            'synthetic-received-key'
        );
        expect(component.form.changedPaths()).toEqual(['showCaptions']);
        expect(settingsStore.updateSettings).not.toHaveBeenCalled();
        expect(snackBar.open).toHaveBeenCalledWith(
            'SETTINGS.TMDB_TRANSFER.SAVED',
            undefined,
            SUCCESS_TOAST
        );
    });

    it('keeps a staged key edit when another tab saves a replacement', async () => {
        await fixture.whenStable();
        const key = component.settingsForm.controls.tmdb.controls.apiKey;
        key.setValue('synthetic-draft-key');
        key.markAsDirty();
        settingsStore.savedTmdbApiKey.set('synthetic-other-tab-key');
        fixture.detectChanges();
        await fixture.whenStable();

        expect(key.value).toBe('synthetic-draft-key');
        expect(component.form.changedPaths()).toContain('tmdb.apiKey');
        await component.form.save(() => undefined);
        expect(settingsStore.updateSettings).toHaveBeenCalledWith(
            { tmdb: { apiKey: 'synthetic-draft-key' } },
            { retryEpgCleanup: false },
            expect.any(Function)
        );
    });

    it('stages the desktop portal pause setting until Save', async () => {
        const checkbox = (fixture.nativeElement as HTMLElement).querySelector(
            '[data-test-id="portal-connectivity-toggle"] button[role="switch"]'
        ) as HTMLButtonElement;
        expect(checkbox).not.toBeNull();
        expect(checkbox.getAttribute('aria-checked')).toBe('true');
        checkbox.click();
        fixture.detectChanges();
        expect(
            component.settingsForm.get('portalConnectivityGuard')?.value
        ).toBe(false);
        expect(window.electron.updateSettings).not.toHaveBeenCalled();
        component.form.hydrateFromStore();
        fixture.detectChanges();
        expect(checkbox.getAttribute('aria-checked')).toBe('true');
        checkbox.click();
        await component.form.save(() => undefined);
        expect(window.electron.updateSettings).toHaveBeenCalledWith(
            expect.objectContaining({ portalConnectivityGuard: false })
        );
    });

    it('stages the posters-only cover wall until Save', async () => {
        setSettingsSection('appearance');
        fixture.detectChanges();
        const checkbox = (fixture.nativeElement as HTMLElement).querySelector(
            '[data-test-id="cover-titles-toggle"] button[role="switch"]'
        ) as HTMLButtonElement;
        expect(checkbox).not.toBeNull();
        expect(checkbox.getAttribute('aria-checked')).toBe('true');

        checkbox.click();
        fixture.detectChanges();

        expect(component.settingsForm.get('showCoverTitles')?.value).toBe(
            false
        );
        expect(settingsStore.updateSettings).not.toHaveBeenCalled();

        await component.form.save(() => undefined);

        expect(settingsStore.updateSettings).toHaveBeenCalledWith(
            expect.objectContaining({ showCoverTitles: false }),
            expect.anything()
        );
    });

    it('hides the portal pause setting when the desktop bridge is unavailable', () => {
        fixture.destroy();
        (window as { electron?: typeof window.electron }).electron = undefined;
        fixture = TestBed.createComponent(SettingsComponent);
        vi.spyOn(
            fixture.componentInstance.appUpdate,
            'checkAppVersion'
        ).mockImplementation(() => undefined);
        fixture.detectChanges();
        expect(
            (fixture.nativeElement as HTMLElement).querySelector(
                '[data-test-id="portal-connectivity-setting"]'
            )
        ).toBeNull();
    });

    describe('Get and set settings on component init', () => {
        const settings = {
            language: Language.GERMAN,
            player: VideoPlayer.Html5Player,
            theme: Theme.DarkTheme,
        };

        it('should init default settings if previous config was not saved', async () => {
            await component.ngOnInit();

            expect(component.settingsForm.value).toEqual(DEFAULT_SETTINGS);
        });

        it('should get and apply custom settings', () => {
            settingsStore._setSettings({
                ...DEFAULT_SETTINGS,
                ...settings,
            });

            component.form.hydrateFromStore();

            expect(component.settingsForm.value).toEqual({
                ...DEFAULT_SETTINGS,
                ...settings,
            });
        });

        // The sections are OnPush and a Discard or backup import patches the
        // form outside their template events, so the section must mark
        // itself on the form's events. The fixture renders on its own here:
        // a forced detectChanges() would hide a section that is not marked.
        it('re-renders section selections after a value-only form patch', async () => {
            setSettingsSection('appearance');
            fixture.detectChanges();
            const darkTheme = () =>
                (fixture.nativeElement as HTMLElement).querySelector(
                    '[data-test-id="DARK_THEME"]'
                );
            fixture.autoDetectChanges();
            await fixture.whenStable();
            expect(darkTheme()?.getAttribute('aria-checked')).toBe('false');

            component.settingsForm.patchValue({ theme: Theme.DarkTheme });
            await fixture.whenStable();

            expect(darkTheme()?.getAttribute('aria-checked')).toBe('true');
        });

        it('hydrates a shared web controls opt-out from the settings store', () => {
            settingsStore._setSettings({
                webPlayerSharedControls: false,
            });

            component.form.hydrateFromStore();

            expect(
                component.settingsForm.get('webPlayerSharedControls')?.value
            ).toBe(false);
        });
    });

    describe('Section outputs', () => {
        it('updates the selected theme through the appearance section and marks the form dirty', () => {
            setSettingsSection('appearance');
            fixture.detectChanges();
            const darkThemeButton = (
                fixture.nativeElement as HTMLElement
            ).querySelector('[data-test-id="DARK_THEME"]') as HTMLButtonElement;

            darkThemeButton.click();
            fixture.detectChanges();

            expect(component.settingsForm.value.theme).toBe(Theme.DarkTheme);
            expect(component.settingsForm.dirty).toBeTruthy();
        });

        it('stages cover size without writing to the store until Save', () => {
            setSettingsSection('appearance');
            fixture.detectChanges();
            const largeCoverButton = (
                fixture.nativeElement as HTMLElement
            ).querySelector(
                '[data-test-id="cover-size-large"]'
            ) as HTMLButtonElement;

            largeCoverButton.click();
            fixture.detectChanges();

            expect(component.settingsForm.value.coverSize).toBe('large');
            expect(component.settingsForm.dirty).toBe(true);
            // An eager write here would make Discard unable to revert it
            expect(settingsStore.updateSettings).not.toHaveBeenCalled();
        });

        // The native file picker sets the EPG control after an await, with
        // no template event in the OnPush section; its status must follow.
        it('shows the source status after a control is set outside the section', async () => {
            setSettingsSection('epg');
            fixture.autoDetectChanges();
            const epgUrls = component.settingsForm.get('epgUrl') as FormArray;
            epgUrls.push(new FormControl(''));
            await fixture.whenStable();
            const status = () =>
                (fixture.nativeElement as HTMLElement).querySelector(
                    'app-epg-source-status'
                );
            expect(status()).toBeNull();

            epgUrls.at(epgUrls.length - 1).setValue('/tmp/guide.xml');
            await fixture.whenStable();

            expect(status()).not.toBeNull();
        });

        it('stages the EPG view mode without writing to the store until Save', () => {
            setSettingsSection('epg');
            fixture.detectChanges();

            const listButton = (
                fixture.nativeElement as HTMLElement
            ).querySelector(
                '[data-test-id="epg-view-mode-list"]'
            ) as HTMLButtonElement;

            listButton.click();
            fixture.detectChanges();

            expect(component.settingsForm.value.epgViewMode).toBe('list');
            expect(component.settingsForm.dirty).toBe(true);
            expect(settingsStore.updateSettings).not.toHaveBeenCalled();
        });
    });

    describe('Dashboard controls', () => {
        it('renders dashboard controls with the expected defaults', () => {
            setSettingsSection('dashboard');
            fixture.detectChanges();

            const nativeElement = fixture.nativeElement as HTMLElement;

            expect(
                nativeElement.querySelector(
                    '[data-test-id="toggle-show-dashboard"]'
                )
            ).not.toBeNull();
            expect(
                nativeElement.querySelector(
                    '[data-test-id="toggle-dashboard-hero"]'
                )
            ).not.toBeNull();
            expect(
                nativeElement.querySelector(
                    '[data-test-id="toggle-dashboard-rail-live-favorites"]'
                )
            ).not.toBeNull();
            expect(
                nativeElement.querySelector(
                    '[data-test-id="toggle-dashboard-rail-recently-watched-live"]'
                )
            ).not.toBeNull();
            expect(
                nativeElement.querySelector(
                    '[data-test-id="toggle-dashboard-rail-favorite-movies-and-series"]'
                )
            ).not.toBeNull();
            expect(component.settingsForm.value.showDashboard).toBe(true);
            expect(component.settingsForm.value.dashboardRails).toEqual(
                DEFAULT_DASHBOARD_RAILS
            );
            expect(component.settingsForm.value.startupBehavior).toBe(
                StartupBehavior.FirstView
            );
            expect(component.settingsForm.value.startupWindowMode).toBe(
                'normal'
            );
        });

        it('disables dashboard surface controls when the dashboard is off', async () => {
            const showDashboard = component.settingsForm.get('showDashboard');
            const dashboardRails = component.settingsForm.get('dashboardRails');

            showDashboard?.setValue(false);
            await fixture.whenStable();

            expect(dashboardRails?.disabled).toBe(true);
            expect(
                component.settingsForm.get('dashboardRails.hero')?.disabled
            ).toBe(true);
            expect(
                component.settingsForm.get('dashboardRails.continueWatching')
                    ?.disabled
            ).toBe(true);

            showDashboard?.setValue(true);
            await fixture.whenStable();

            expect(dashboardRails?.enabled).toBe(true);
            expect(
                component.settingsForm.get('dashboardRails.hero')?.enabled
            ).toBe(true);
        });
    });

    describe('Unsaved-changes bar', () => {
        const unsavedBar = () =>
            (fixture.nativeElement as HTMLElement).querySelector(
                '[data-test-id="settings-unsaved-bar"]'
            );

        it('stays hidden while the form is pristine', () => {
            expect(unsavedBar()).toBeNull();
        });

        it('appears once an edit lands and survives a section switch', () => {
            component.settingsForm.get('theme')?.setValue(Theme.DarkTheme);
            component.settingsForm.markAsDirty();
            fixture.detectChanges();

            expect(unsavedBar()).not.toBeNull();

            // The form lives on the page component, not the section pages —
            // moving to another section must not swallow the pending edit.
            setSettingsSection('about');
            fixture.detectChanges();

            expect(unsavedBar()).not.toBeNull();
            expect(component.settingsForm.dirty).toBe(true);
        });

        it('hides again after a successful save', async () => {
            const save = vi.spyOn(component.form, 'save');
            component.settingsForm.get('theme')?.setValue(Theme.DarkTheme);
            component.settingsForm.markAsDirty();
            fixture.detectChanges();

            component.onSubmit();
            await save.mock.results[0].value;
            await fixture.whenStable();
            fixture.detectChanges();

            expect(component.settingsForm.pristine).toBe(true);
            expect(unsavedBar()).toBeNull();
        });

        it.each(['storage', 'backend'])(
            'keeps later edits dirty when the %s save completes',
            async (pendingStep) => {
                await fixture.whenStable();
                let finishSave!: () => void;
                const pending = new Promise<void>((resolve) => {
                    finishSave = resolve;
                });
                if (pendingStep === 'storage') {
                    settingsStore.applyNextUpdateThen(() => pending);
                } else {
                    vi.spyOn(
                        window.electron,
                        'updateSettings'
                    ).mockReturnValueOnce(pending);
                }
                component.settingsForm.patchValue({
                    playerAmbientMode: true,
                    startupWindowMode: 'maximized',
                });
                component.settingsForm.markAsDirty();
                const save = vi.spyOn(component.form, 'save');
                component.onSubmit();
                await Promise.resolve();

                component.settingsForm.patchValue({
                    playerAmbientMode: false,
                    startupWindowMode: 'normal',
                });
                component.settingsForm.markAsDirty();
                finishSave();
                await save.mock.results[0].value;
                await fixture.whenStable();

                expect(component.settingsForm.dirty).toBe(true);
                expect(component.form.changedPaths()).toEqual([
                    'playerAmbientMode',
                    'startupWindowMode',
                ]);
                expect(component.form.restartPendingControls()).toEqual([
                    'startupWindowMode',
                ]);
                expect(window.electron.updateSettings).toHaveBeenCalledWith(
                    expect.objectContaining({
                        playerAmbientMode: true,
                        startupWindowMode: 'maximized',
                    })
                );
                component.settingsForm.patchValue({
                    playerAmbientMode: true,
                    startupWindowMode: 'maximized',
                });
                expect(component.form.changedPaths()).toEqual([]);
            }
        );

        it.each([
            { pendingStep: 'storage', failed: false },
            { pendingStep: 'backend', failed: false },
            { pendingStep: 'storage', failed: true },
            { pendingStep: 'backend', failed: true },
        ])(
            'ignores an older $pendingStep save after a newer save (failed: $failed)',
            async ({ pendingStep, failed }) => {
                await fixture.whenStable();
                const changeLanguage = vi
                    .spyOn(TestBed.inject(AppDateLocaleService), 'use')
                    .mockResolvedValue(undefined);
                let finishOlderSave!: () => void;
                let failOlderSave!: (error: Error) => void;
                const pending = new Promise<void>((resolve, reject) => {
                    finishOlderSave = resolve;
                    failOlderSave = reject;
                });
                if (pendingStep === 'storage') {
                    settingsStore.applyNextUpdateThen(() => pending);
                } else {
                    vi.spyOn(
                        window.electron,
                        'updateSettings'
                    ).mockReturnValueOnce(pending);
                }
                component.settingsForm.patchValue({
                    language: Language.GERMAN,
                    startupWindowMode: 'maximized',
                });
                component.settingsForm.markAsDirty();
                const older = component.form.save(() =>
                    component.applyChangedSettings()
                );
                await Promise.resolve();

                component.settingsForm.patchValue({
                    language: Language.FRENCH,
                    startupWindowMode: 'normal',
                });
                await component.form.save(() =>
                    component.applyChangedSettings()
                );
                expect(component.settingsForm.pristine).toBe(true);

                if (failed) failOlderSave(new Error('Superseded save failed'));
                else finishOlderSave();
                await older;
                await fixture.whenStable();

                expect(component.settingsForm.pristine).toBe(true);
                expect(component.form.changedPaths()).toEqual([]);
                expect(component.form.restartPendingControls()).toEqual([]);
                expect(changeLanguage).toHaveBeenLastCalledWith(
                    Language.FRENCH
                );
                expect(window.electron.updateSettings).toHaveBeenLastCalledWith(
                    expect.objectContaining({ language: Language.FRENCH })
                );
            }
        );

        it('preserves a newer theme preview while applying only the submitted language', async () => {
            await fixture.whenStable();
            const changeTheme = vi.spyOn(
                TestBed.inject(SettingsService),
                'changeTheme'
            );
            const changeLanguage = vi
                .spyOn(TestBed.inject(AppDateLocaleService), 'use')
                .mockResolvedValue(undefined);
            let finishUpdate!: () => void;
            const pending = new Promise<void>((resolve) => {
                finishUpdate = resolve;
            });
            vi.spyOn(window.electron, 'updateSettings').mockReturnValueOnce(
                pending
            );
            component.form.selectTheme(Theme.DarkTheme);
            component.settingsForm.patchValue({ language: Language.GERMAN });
            const save = vi.spyOn(component.form, 'save');
            component.onSubmit();
            await Promise.resolve();

            component.form.selectTheme(Theme.LightTheme);
            component.settingsForm.patchValue({ language: Language.FRENCH });
            finishUpdate();
            await save.mock.results[0].value;
            await fixture.whenStable();

            expect(changeTheme).toHaveBeenLastCalledWith(Theme.LightTheme);
            expect(changeLanguage).toHaveBeenLastCalledWith(Language.GERMAN);
            expect(component.settingsForm.value.theme).toBe(Theme.LightTheme);
            expect(component.settingsForm.dirty).toBe(true);
            expect(component.form.changedPaths()).toEqual([
                'language',
                'theme',
            ]);
        });

        // The page owns the bar and is OnPush, and Save marks the form
        // pristine after an async store write, also on a page without a form
        // section. `pristine` and `valid` read the form's state signals, so
        // the page re-renders without a form subscription; no forced render
        // here, so a regression shows.
        it('hides after a save on a page without a form section', async () => {
            const save = vi.spyOn(component.form, 'save');
            setSettingsSection('backup');
            fixture.autoDetectChanges();
            component.settingsForm.get('theme')?.setValue(Theme.DarkTheme);
            component.settingsForm.markAsDirty();
            await fixture.whenStable();
            expect(unsavedBar()).not.toBeNull();

            component.onSubmit();
            await save.mock.results[0].value;
            await fixture.whenStable();
            // The render the form event scheduled runs in the next macrotask.
            await new Promise((resolve) => setTimeout(resolve));

            expect(component.settingsForm.pristine).toBe(true);
            expect(unsavedBar()).toBeNull();
        });

        it('counts the staged changes and marks their pages in the navigation', () => {
            const settingsCtx = TestBed.inject(SettingsContextService);
            const message = () =>
                (fixture.nativeElement as HTMLElement).querySelector(
                    '[data-test-id="settings-unsaved-message"]'
                )?.textContent;

            component.settingsForm.get('theme')?.setValue(Theme.DarkTheme);
            component.settingsForm.markAsDirty();
            fixture.detectChanges();

            expect(component.changeCount()).toBe(1);
            expect(component.unsavedMessageKey()).toBe(
                'SETTINGS.UNSAVED_CHANGES_ONE'
            );
            expect(settingsCtx.dirtySections()).toEqual(
                new Set(['appearance'])
            );

            component.settingsForm
                .get('dashboardRails.hero')
                ?.setValue(!DEFAULT_DASHBOARD_RAILS.hero);
            component.settingsForm.get('showCaptions')?.setValue(true);
            fixture.detectChanges();

            expect(component.changeCount()).toBe(3);
            expect(component.unsavedMessageKey()).toBe(
                'SETTINGS.UNSAVED_CHANGES_COUNT'
            );
            expect(message()).toContain('SETTINGS.UNSAVED_CHANGES_COUNT');
            expect(settingsCtx.dirtySections()).toEqual(
                new Set(['appearance', 'dashboard', 'playback'])
            );

            // Reverting by hand leaves the form dirty but counts nothing.
            component.settingsForm.get('theme')?.setValue(Theme.SystemTheme);
            component.settingsForm
                .get('dashboardRails.hero')
                ?.setValue(DEFAULT_DASHBOARD_RAILS.hero);
            component.settingsForm.get('showCaptions')?.setValue(false);
            fixture.detectChanges();

            expect(component.changeCount()).toBe(0);
            expect(component.unsavedMessageKey()).toBe(
                'SETTINGS.UNSAVED_CHANGES'
            );
            expect(settingsCtx.dirtySections().size).toBe(0);
            expect(unsavedBar()).not.toBeNull();
        });

        it('saves on Ctrl/Cmd+S while valid and dirty, and swallows the browser save otherwise', async () => {
            const press = (init: KeyboardEventInit) => {
                const event = new KeyboardEvent('keydown', {
                    key: 's',
                    bubbles: true,
                    cancelable: true,
                    ...init,
                });
                document.dispatchEvent(event);
                return event;
            };

            // Nothing staged: the page still keeps the browser dialog away.
            expect(press({ ctrlKey: true }).defaultPrevented).toBe(true);
            expect(settingsStore.updateSettings).not.toHaveBeenCalled();

            component.settingsForm.get('theme')?.setValue(Theme.DarkTheme);
            component.settingsForm.markAsDirty();
            fixture.detectChanges();

            // A plain "s" or a chord with Shift is not the shortcut.
            expect(press({}).defaultPrevented).toBe(false);
            expect(
                press({ metaKey: true, shiftKey: true }).defaultPrevented
            ).toBe(false);
            expect(settingsStore.updateSettings).not.toHaveBeenCalled();

            // The phone drawer makes the page inert: the chord is not ours.
            const host = fixture.nativeElement as HTMLElement;
            host.setAttribute('inert', '');
            expect(press({ metaKey: true }).defaultPrevented).toBe(false);
            expect(settingsStore.updateSettings).not.toHaveBeenCalled();
            host.removeAttribute('inert');

            // Nor while a dialog (the leave dialog) or a select panel is open.
            const backdrop = document.createElement('div');
            backdrop.className = 'cdk-overlay-backdrop';
            document.body.appendChild(backdrop);
            expect(press({ metaKey: true }).defaultPrevented).toBe(false);
            expect(settingsStore.updateSettings).not.toHaveBeenCalled();
            backdrop.remove();

            expect(press({ metaKey: true }).defaultPrevented).toBe(true);
            await fixture.whenStable();

            expect(settingsStore.updateSettings).toHaveBeenCalledTimes(1);
            expect(component.settingsForm.pristine).toBe(true);
        });

        it('notices a saved change that waits for a restart until dismissed', async () => {
            const notice = () =>
                (fixture.nativeElement as HTMLElement).querySelector(
                    '[data-test-id="settings-restart-notice"]'
                );

            component.settingsForm.get('theme')?.setValue(Theme.DarkTheme);
            component.settingsForm.markAsDirty();
            component.onSubmit();
            await fixture.whenStable();
            fixture.detectChanges();

            // A live change says nothing about restarting.
            expect(notice()).toBeNull();

            component.settingsForm
                .get('startupWindowMode')
                ?.setValue('maximized');
            component.settingsForm.markAsDirty();
            component.onSubmit();
            await fixture.whenStable();
            fixture.detectChanges();

            expect(component.form.restartPendingControls()).toEqual([
                'startupWindowMode',
            ]);
            expect(notice()).not.toBeNull();

            // Saving the launch value back withdraws the notice: nothing
            // waits for a restart any more.
            component.settingsForm.get('startupWindowMode')?.setValue('normal');
            component.settingsForm.markAsDirty();
            component.onSubmit();
            await fixture.whenStable();
            fixture.detectChanges();

            expect(component.form.restartPendingControls()).toEqual([]);
            expect(notice()).toBeNull();

            component.settingsForm
                .get('startupWindowMode')
                ?.setValue('fullscreen');
            component.settingsForm.markAsDirty();
            component.onSubmit();
            await fixture.whenStable();
            fixture.detectChanges();
            expect(notice()).not.toBeNull();

            (
                notice()?.querySelector(
                    '[data-test-id="settings-restart-later"]'
                ) as HTMLButtonElement
            ).click();
            fixture.detectChanges();

            expect(notice()).toBeNull();

            // Later holds: an unrelated save does not bring the reminder back.
            component.settingsForm.get('theme')?.setValue(Theme.LightTheme);
            component.settingsForm.markAsDirty();
            component.onSubmit();
            await fixture.whenStable();
            fixture.detectChanges();
            expect(notice()).toBeNull();

            // A different restart value is news again.
            component.settingsForm
                .get('startupWindowMode')
                ?.setValue('maximized');
            component.settingsForm.markAsDirty();
            component.onSubmit();
            await fixture.whenStable();
            fixture.detectChanges();
            expect(notice()).not.toBeNull();
        });

        it('keeps the launch values across settings visits', async () => {
            component.settingsForm
                .get('startupWindowMode')
                ?.setValue('maximized');
            component.settingsForm.markAsDirty();
            component.onSubmit();
            await fixture.whenStable();
            expect(component.form.restartPendingControls()).toEqual([
                'startupWindowMode',
            ]);

            // Leave settings and come back: the page and its form are new,
            // but the app still runs with the launch value.
            fixture.destroy();
            fixture = TestBed.createComponent(SettingsComponent);
            component = fixture.componentInstance;
            stubSettingsSideEffects(component);
            const loadSettings = vi.spyOn(component.form, 'loadSettings');
            fixture.detectChanges();
            // Angular stability can precede the async ngOnInit hydration.
            await loadSettings.mock.results[0].value;
            await fixture.whenStable();
            expect(component.form.restartPendingControls()).toEqual([
                'startupWindowMode',
            ]);

            // Saving the launch value back withdraws the notice here too.
            component.settingsForm.get('startupWindowMode')?.setValue('normal');
            component.settingsForm.markAsDirty();
            component.onSubmit();
            await fixture.whenStable();
            expect(component.form.restartPendingControls()).toEqual([]);
        });

        it('asks for a restart only to switch a running couch mode off', async () => {
            const root = document.documentElement;
            root.classList.remove(COUCH_MODE_CLASS);
            const save = async (couchMode: boolean) => {
                component.settingsForm.get('couchMode')?.setValue(couchMode);
                component.settingsForm.markAsDirty();
                component.onSubmit();
                await fixture.whenStable();
            };

            // Switching it on applies at once.
            await save(true);
            expect(component.form.restartPendingControls()).toEqual([]);

            root.classList.add(COUCH_MODE_CLASS);
            await save(false);
            expect(component.form.restartPendingControls()).toEqual([
                'couchMode',
            ]);

            await save(true);
            expect(component.form.restartPendingControls()).toEqual([]);
        });

        it('compares the compatibility mode against the engine the app runs', async () => {
            // The probe answer is withdrawn so the page's own effect does
            // not overwrite the running values this test sets by hand.
            component.embeddedMpv.support.set(null);
            fixture.detectChanges();
            // Stored true, but the app launched on the other engine.
            component.form.setRunningValue('embeddedMpvNativeView', false);
            component.settingsForm.get('embeddedMpvNativeView')?.setValue(true);
            component.settingsForm.markAsDirty();
            component.onSubmit();
            await fixture.whenStable();

            expect(component.form.restartPendingControls()).toEqual([
                'embeddedMpvNativeView',
            ]);

            // A staged, unsaved edit back to the launch value changes nothing:
            // the saved setting still needs the restart.
            component.settingsForm
                .get('embeddedMpvNativeView')
                ?.setValue(false);
            component.form.setRunningValue('embeddedMpvNativeView', false);
            expect(component.form.restartPendingControls()).toEqual([
                'embeddedMpvNativeView',
            ]);

            // The engine catches up (a later probe reports native view): the
            // notice goes without another save.
            component.form.setRunningValue('embeddedMpvNativeView', true);
            expect(component.form.restartPendingControls()).toEqual([]);
        });

        it('takes the running engine from the probe where frame-copy is available', async () => {
            Object.assign(component.embeddedMpv, {
                frameCopyAvailable: signal(true),
            });
            // Frame-copy is usable, yet this launch runs native-view (an env
            // override, or Embedded MPV was picked after launch): the saved
            // default needs a restart to apply.
            settingsStore._setSettings({ player: VideoPlayer.EmbeddedMpv });
            component.embeddedMpv.support.set({
                supported: true,
                platform: 'darwin',
                engine: 'native',
                frameCopyAvailable: true,
            });
            fixture.detectChanges();
            await fixture.whenStable();

            expect(component.form.restartPendingControls()).toEqual([
                'embeddedMpvNativeView',
            ]);
        });

        it('asks for no engine restart while another player is saved', async () => {
            Object.assign(component.embeddedMpv, {
                frameCopyAvailable: signal(true),
            });
            component.embeddedMpv.support.set({
                supported: true,
                platform: 'darwin',
                engine: 'native',
                frameCopyAvailable: true,
            });
            fixture.detectChanges();
            await fixture.whenStable();

            expect(component.form.restartPendingControls()).toEqual([]);
        });

        it('asks for no restart when the engine choice cannot change what runs', async () => {
            // Frame-copy is not available: both values run native-view, so
            // the page dropped the control from the launch record.
            component.form.setRunningValue('embeddedMpvNativeView', undefined);
            component.settingsForm.get('embeddedMpvNativeView')?.setValue(true);
            component.settingsForm.markAsDirty();
            component.onSubmit();
            await fixture.whenStable();

            expect(component.form.restartPendingControls()).toEqual([]);
        });

        it('discard reverts a staged cover size (regression: eager persist made it stick)', () => {
            setSettingsSection('appearance');
            fixture.detectChanges();
            const largeCoverButton = (
                fixture.nativeElement as HTMLElement
            ).querySelector(
                '[data-test-id="cover-size-large"]'
            ) as HTMLButtonElement;
            largeCoverButton.click();
            fixture.detectChanges();
            expect(component.settingsForm.value.coverSize).toBe('large');

            component.discardChanges();

            expect(component.settingsForm.value.coverSize).toBe('medium');
            expect(component.settingsForm.pristine).toBe(true);
            expect(settingsStore.updateSettings).not.toHaveBeenCalled();
        });

        it('discard reverts to the stored values and hides the bar', () => {
            const storedTheme = component.settingsForm.value.theme;
            component.settingsForm.get('theme')?.setValue(Theme.DarkTheme);
            component.settingsForm.markAsDirty();
            fixture.detectChanges();

            component.discardChanges();
            fixture.detectChanges();

            expect(component.settingsForm.value.theme).toBe(storedTheme);
            expect(component.settingsForm.pristine).toBe(true);
            expect(unsavedBar()).toBeNull();
        });
    });

    describe('Saving', () => {
        it('shows the save confirmation snackbar at the bottom center with the settings offset class', () => {
            vi.spyOn(translate, 'instant').mockReturnValue('Settings saved');

            component.applyChangedSettings();

            expect(snackBar.open).toHaveBeenCalledWith(
                'Settings saved',
                undefined,
                SUCCESS_TOAST
            );
        });

        it('saves only the staged edits and mirrors the merged settings', async () => {
            const updateSettings = vi.spyOn(window.electron, 'updateSettings');
            component.settingsForm.get('showCaptions')?.setValue(true);
            component.settingsForm.markAsDirty();

            component.onSubmit();
            await fixture.whenStable();

            expect(settingsStore.updateSettings).toHaveBeenCalledWith(
                { showCaptions: true },
                { retryEpgCleanup: false }
            );
            // The desktop backend gets the whole merged object, as before.
            expect(updateSettings).toHaveBeenCalledWith({
                ...DEFAULT_SETTINGS,
                showCaptions: true,
            });
        });

        it('saves a shared web controls opt-out on submit', async () => {
            component.settingsForm
                .get('webPlayerSharedControls')
                ?.setValue(false);

            component.onSubmit();
            await fixture.whenStable();

            expect(settingsStore.updateSettings).toHaveBeenCalledWith(
                expect.objectContaining({
                    webPlayerSharedControls: false,
                }),
                { retryEpgCleanup: false }
            );
        });

        it('clears external player paths in Electron when saved as empty', async () => {
            const setMpvPlayerPath = vi.spyOn(
                window.electron,
                'setMpvPlayerPath'
            );
            const setVlcPlayerPath = vi.spyOn(
                window.electron,
                'setVlcPlayerPath'
            );

            component.settingsForm.patchValue({
                mpvPlayerPath: '',
                vlcPlayerPath: '',
            });

            component.onSubmit();
            await fixture.whenStable();

            expect(setMpvPlayerPath).toHaveBeenCalledWith('');
            expect(setVlcPlayerPath).toHaveBeenCalledWith('');
        });

        it('saves external player command-line arguments with the settings payload', async () => {
            const updateSettings = vi.spyOn(window.electron, 'updateSettings');

            component.settingsForm.patchValue({
                mpvPlayerArguments: '--screen=1\n--geometry=1280x720',
                vlcPlayerArguments: '--qt-fullscreen-screennumber=1',
            });

            component.onSubmit();
            await fixture.whenStable();

            expect(settingsStore.updateSettings).toHaveBeenCalledWith(
                expect.objectContaining({
                    mpvPlayerArguments: '--screen=1\n--geometry=1280x720',
                    vlcPlayerArguments: '--qt-fullscreen-screennumber=1',
                }),
                { retryEpgCleanup: false }
            );
            expect(updateSettings).toHaveBeenCalledWith(
                expect.objectContaining({
                    mpvPlayerArguments: '--screen=1\n--geometry=1280x720',
                    vlcPlayerArguments: '--qt-fullscreen-screennumber=1',
                })
            );
        });

        it('preserves saved EPG settings when saving from the web settings form', async () => {
            fixture.destroy();
            (window as { electron?: typeof window.electron }).electron =
                undefined;

            settingsStore._setSettings({
                epgUrl: ['https://example.com/guide.xml'],
                preferUploadedEpgOverXtream: true,
            });

            const webFixture = TestBed.createComponent(SettingsComponent);
            const webComponent = webFixture.componentInstance;
            stubSettingsSideEffects(webComponent);
            const loadSettings = vi.spyOn(webComponent.form, 'loadSettings');
            webFixture.detectChanges();
            expect(loadSettings).toHaveBeenCalledTimes(1);
            // Await hydration before editing; Zone cannot track native awaits.
            await loadSettings.mock.results[0].value;
            await webFixture.whenStable();

            webComponent.settingsForm.patchValue({ theme: Theme.DarkTheme });
            webComponent.onSubmit();
            await webFixture.whenStable();

            // Only the edit is written; the stored XMLTV settings stay as
            // they are instead of being rewritten from the form.
            expect(settingsStore.updateSettings).toHaveBeenCalledWith(
                { theme: Theme.DarkTheme },
                { retryEpgCleanup: false }
            );
            expect(settingsStore.getSettings()).toEqual(
                expect.objectContaining({
                    epgUrl: ['https://example.com/guide.xml'],
                    preferUploadedEpgOverXtream: true,
                    theme: Theme.DarkTheme,
                })
            );

            webFixture.destroy();
        });

        it('saves the EPG display settings from the browser PWA form and keeps the stored XMLTV ones', async () => {
            fixture.destroy();
            (window as { electron?: typeof window.electron }).electron =
                undefined;
            // Without XMLTV import and data management the form has no
            // `epgUrl` array or Xtream preference, only the display controls.
            Object.assign(epgBridge, {
                supportsImport: false,
                supportsDataManagement: false,
            });

            settingsStore._setSettings({
                epgUrl: ['https://example.com/guide.xml'],
                preferUploadedEpgOverXtream: true,
            });

            const pwaFixture = TestBed.createComponent(SettingsComponent);
            const pwaComponent = pwaFixture.componentInstance;
            stubSettingsSideEffects(pwaComponent);
            const loadSettings = vi.spyOn(pwaComponent.form, 'loadSettings');
            pwaFixture.detectChanges();
            expect(loadSettings).toHaveBeenCalledTimes(1);
            await loadSettings.mock.results[0].value;
            await pwaFixture.whenStable();

            expect(pwaComponent.settingsForm.get('epgUrl')).toBeNull();
            pwaComponent.settingsForm.patchValue({ epgOffsetMinutes: 60 });
            pwaComponent.onSubmit();
            await pwaFixture.whenStable();

            expect(settingsStore.updateSettings).toHaveBeenCalledWith(
                { epgOffsetMinutes: 60 },
                { retryEpgCleanup: false }
            );
            expect(settingsStore.getSettings()).toEqual(
                expect.objectContaining({
                    epgOffsetMinutes: 60,
                    epgUrl: ['https://example.com/guide.xml'],
                    preferUploadedEpgOverXtream: true,
                })
            );

            pwaFixture.destroy();
        });
    });
});
