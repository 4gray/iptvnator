import type { Mock } from 'vitest';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { FormControl, FormGroup, ReactiveFormsModule } from '@angular/forms';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { PlayerPictureStore } from '@iptvnator/services/player-picture';
import { StreamFormat, VideoPlayer } from '@iptvnator/shared/interfaces';
import { SettingsPlaybackSectionComponent } from './settings-playback-section.component';

const MPV_PATH_DESCRIPTION =
    'Set the path to MPV. On macOS you can use the MPV app bundle, such as /Applications/mpv.app, or the executable path.';
const MPV_COMPATIBLE_PLAYER_TIP =
    'IINA can be launched as an MPV-compatible player on macOS, but use its executable path, such as /Applications/IINA.app/Contents/MacOS/iina-cli or /Applications/IINA.app/Contents/MacOS/IINA. IPTVnator controls, position polling, and reuse-instance behavior are guaranteed only for MPV IPC.';
const VLC_PATH_DESCRIPTION =
    'Set the path to VLC. On macOS you can use the VLC app bundle, such as /Applications/VLC.app, or the executable path.';
const MPV_ARGUMENTS_PLACEHOLDER =
    '--ontop\n--autofit=640x360\n--geometry=+80+80';
const VLC_ARGUMENTS_PLACEHOLDER = '--video-on-top\n--width=640\n--height=360';
const WEB_PLAYER_SHARED_CONTROLS_LABEL =
    'Unified controls for web players (experimental)';

describe('SettingsPlaybackSectionComponent', () => {
    let fixture: ComponentFixture<SettingsPlaybackSectionComponent>;

    // The picture store loads settings lazily. Finish before Vitest closes this VM.
    afterAll(() => vi.dynamicImportSettled());

    const queryByTestId = (testId: string): Element | null =>
        fixture.nativeElement.querySelector(`[data-test-id="${testId}"]`);

    beforeEach(async () => {
        await TestBed.configureTestingModule({
            imports: [
                SettingsPlaybackSectionComponent,
                NoopAnimationsModule,
                ReactiveFormsModule,
                TranslateModule.forRoot(),
            ],
        }).compileComponents();

        const translate = TestBed.inject(TranslateService);
        translate.setTranslation(
            'en',
            {
                SETTINGS: {
                    MPV_PLAYER_PATH_DESCRIPTION: MPV_PATH_DESCRIPTION,
                    MPV_COMPATIBLE_PLAYER_TIP: MPV_COMPATIBLE_PLAYER_TIP,
                    VLC_PLAYER_PATH_DESCRIPTION: VLC_PATH_DESCRIPTION,
                    WEB_PLAYER_SHARED_CONTROLS:
                        WEB_PLAYER_SHARED_CONTROLS_LABEL,
                    PLAYER_PATH_PLACEHOLDER: 'Detected automatically',
                    RECORDING_FOLDER_PLACEHOLDER: 'System Downloads folder',
                },
            },
            true
        );
        translate.use('en');

        fixture = TestBed.createComponent(SettingsPlaybackSectionComponent);
        fixture.componentRef.setInput('form', createForm());
        fixture.componentRef.setInput('players', [
            {
                id: VideoPlayer.VideoJs,
                labelKey: 'SETTINGS.PLAYER_VIDEOJS',
            },
            {
                id: VideoPlayer.MPV,
                labelKey: 'SETTINGS.PLAYER_MPV',
            },
        ]);
        fixture.componentRef.setInput('streamFormatEnum', StreamFormat);
    });

    it.each(['mpv', 'vlc'] as const)(
        'keeps the %s path editor mounted after a successful probe while editing',
        (player) => {
            fixture.componentRef.setInput(
                'form',
                createForm(player === 'mpv' ? VideoPlayer.MPV : VideoPlayer.VLC)
            );
            fixture.componentRef.setInput(
                'supportsExternalPlayerPathSettings',
                true
            );
            fixture.componentInstance.externalAvailability.set({
                mpv: false,
                vlc: false,
            });
            fixture.detectChanges();
            const input = fixture.nativeElement.querySelector(
                `#${player}PlayerPath`
            );
            const control =
                fixture.componentInstance.form().controls[
                    `${player}PlayerPath`
                ];
            control.markAsDirty();
            control.setValue('D:\\Players\\portable');
            fixture.componentInstance.externalAvailability.set({
                mpv: true,
                vlc: true,
            });
            fixture.detectChanges();
            expect(
                fixture.nativeElement.querySelector(`#${player}PlayerPath`)
            ).toBe(input);
        }
    );

    it.each([
        VideoPlayer.Html5Player,
        VideoPlayer.VideoJs,
        VideoPlayer.ArtPlayer,
        VideoPlayer.EmbeddedMpv,
    ])('stages mini player changes for %s', (player) => {
        const form = createForm(player);
        fixture.componentRef.setInput('form', form);
        fixture.detectChanges();
        const toggle =
            queryByTestId('mini-player-toggle')?.querySelector('button');
        expect(toggle?.getAttribute('aria-checked')).toBe('false');
        toggle?.click();
        expect(form.get('miniPlayerEnabled')?.value).toBe(true);
        expect(form.dirty).toBe(true);
    });

    it('shows saved picture adjustments for shared web controls and resets them', () => {
        const picture = TestBed.inject(PlayerPictureStore);
        picture.reset();
        picture.commit({ brightness: 12 });
        fixture.componentInstance
            .form()
            .controls.webPlayerSharedControls.setValue(true);
        fixture.detectChanges();

        const reset = queryByTestId(
            'player-picture-setting-reset'
        ) as HTMLButtonElement;
        expect(
            queryByTestId('player-picture-setting-summary')?.textContent
        ).toContain('+12');
        expect(reset.disabled).toBe(false);

        reset.click();
        fixture.detectChanges();

        expect(picture.values().brightness).toBe(0);
        expect(reset.disabled).toBe(true);
    });

    it('rejects an old probe response immediately after the paths change', async () => {
        const previous = Object.getOwnPropertyDescriptor(window, 'electron');
        let resolveProbe!: (result: { mpv: boolean; vlc: boolean }) => void;
        Object.defineProperty(window, 'electron', {
            configurable: true,
            value: {
                getExternalPlayerAvailability: vi.fn(
                    () =>
                        new Promise((resolve) => {
                            resolveProbe = resolve;
                        })
                ),
            },
        });
        try {
            fixture.componentRef.setInput(
                'supportsExternalPlayerPathSettings',
                true
            );
            fixture.detectChanges();
            fixture.componentInstance
                .form()
                .controls.mpvPlayerPath.setValue('D:\\New\\mpv.exe');
            resolveProbe({ mpv: true, vlc: true });
            await Promise.resolve();
            await Promise.resolve();
            expect(fixture.componentInstance.externalAvailability()).toEqual({
                mpv: null,
                vlc: null,
            });
        } finally {
            if (previous) Object.defineProperty(window, 'electron', previous);
            else Reflect.deleteProperty(window, 'electron');
        }
    });

    it('keeps missing players selectable without exposing unused configuration', async () => {
        fixture.componentRef.setInput(
            'supportsExternalPlayerPathSettings',
            true
        );
        fixture.componentInstance.externalAvailability.set({
            mpv: false,
            vlc: true,
        });
        fixture.detectChanges();
        expect(
            fixture.componentInstance.externalPlayerUnavailable(VideoPlayer.MPV)
        ).toBe(true);
        expect(
            fixture.componentInstance.externalPlayerUnavailable(VideoPlayer.VLC)
        ).toBe(false);
        expect(
            fixture.nativeElement.querySelector('#mpvPlayerPath')
        ).toBeNull();
        expect(queryByTestId('mpv-player-arguments-setting')).toBeNull();
        fixture.nativeElement
            .querySelector('[data-test-id="select-video-player"]')
            .click();
        fixture.detectChanges();
        await fixture.whenStable();
        const mpv = document.body.querySelector<HTMLElement>(
            '[data-test-id="mpv"]'
        ) as HTMLElement;
        expect(mpv.getAttribute('aria-disabled')).toBe('false');
        expect(mpv.textContent).toContain(
            'SETTINGS.EXTERNAL_PLAYER_UNAVAILABLE'
        );
        mpv.click();
        fixture.detectChanges();
        expect(fixture.componentInstance.form().value.player).toBe(
            VideoPlayer.MPV
        );
        const rows = fixture.nativeElement.querySelectorAll(
            '.settings-card .setting-item'
        );
        expect(rows[1].getAttribute('data-setting-id')).toBe('mpv-player-path');
        expect(
            fixture.nativeElement.querySelector('#vlcPlayerPath')
        ).toBeNull();
    });

    describe('availability checks', () => {
        let previous: PropertyDescriptor | undefined;
        let probe: Mock;

        beforeEach(() => {
            previous = Object.getOwnPropertyDescriptor(window, 'electron');
            probe = vi.fn().mockResolvedValue({ mpv: true, vlc: null });
            Object.defineProperty(window, 'electron', {
                configurable: true,
                value: { getExternalPlayerAvailability: probe },
            });
            fixture.componentRef.setInput(
                'supportsExternalPlayerPathSettings',
                true
            );
            fixture.componentRef.setInput('form', createForm(VideoPlayer.MPV));
        });

        afterEach(() => {
            if (previous) Object.defineProperty(window, 'electron', previous);
            else Reflect.deleteProperty(window, 'electron');
        });

        it('checks only path edits and immediately clears stale results', async () => {
            fixture.detectChanges();
            await fixture.componentInstance.refreshExternalAvailability();
            expect(fixture.componentInstance.externalAvailability().mpv).toBe(
                true
            );
            probe.mockClear();
            const form = fixture.componentInstance.form();
            form.controls.player.setValue(VideoPlayer.VLC);
            form.controls.mpvReuseInstance.setValue(false);
            await new Promise((resolve) => setTimeout(resolve, 350));
            expect(probe).not.toHaveBeenCalled();
            form.controls.mpvPlayerPath.setValue('/synthetic/players/mpv');
            expect(fixture.componentInstance.externalAvailability()).toEqual({
                mpv: null,
                vlc: null,
            });
            expect(fixture.componentInstance.checkingExternalPlayers()).toBe(
                true
            );
            await new Promise((resolve) => setTimeout(resolve, 350));
            expect(probe).toHaveBeenCalledTimes(1);
            expect(probe).toHaveBeenCalledWith({
                mpv: '/synthetic/players/mpv',
                vlc: '',
            });
            expect(fixture.componentInstance.checkingExternalPlayers()).toBe(
                false
            );
        });

        it('announces found, missing and unknown results and allows a manual recheck', async () => {
            fixture.detectChanges();
            await fixture.whenStable();
            await fixture.componentInstance.refreshExternalAvailability();
            fixture.detectChanges();
            const status = queryByTestId(
                'external-player-status'
            ) as HTMLElement;
            expect(status.getAttribute('role')).toBe('status');
            expect(status.textContent).toContain(
                'SETTINGS.EXTERNAL_PLAYER_FOUND'
            );
            probe.mockResolvedValue({ mpv: false, vlc: null });
            (queryByTestId('check-external-players') as HTMLElement).click();
            fixture.detectChanges();
            expect(status.textContent).toContain(
                'SETTINGS.EXTERNAL_PLAYER_CHECKING'
            );
            await fixture.whenStable();
            fixture.detectChanges();
            expect(status.textContent).toContain(
                'SETTINGS.EXTERNAL_PLAYER_INSTALL_HINT'
            );
            probe.mockRejectedValue(new Error('Synthetic unavailable bridge'));
            await fixture.componentInstance.refreshExternalAvailability();
            fixture.detectChanges();
            expect(status.textContent).toContain(
                'SETTINGS.EXTERNAL_PLAYER_UNKNOWN'
            );
            expect(fixture.componentInstance.checkingExternalPlayers()).toBe(
                false
            );
        });
    });

    it('keeps unknown availability and built-in players selectable', () => {
        expect(
            fixture.componentInstance.externalPlayerUnavailable(VideoPlayer.MPV)
        ).toBe(false);
        expect(
            fixture.componentInstance.externalPlayerUnavailable(
                VideoPlayer.VideoJs
            )
        ).toBe(false);
    });

    it('hides the external-player double-click option when managed external players are unsupported', () => {
        fixture.componentRef.setInput('form', createForm(VideoPlayer.MPV));
        fixture.componentRef.setInput('isDesktop', true);
        fixture.componentRef.setInput('supportsManagedExternalPlayers', false);
        fixture.detectChanges();

        expect(
            queryByTestId('external-player-double-click-setting')
        ).toBeNull();
        expect(fixture.nativeElement.textContent).not.toContain(
            'SETTINGS.OPEN_STREAM_ON_DOUBLE_CLICK'
        );
    });

    it('hides the external-player double-click option for embedded players', () => {
        fixture.componentRef.setInput('isDesktop', true);
        fixture.componentRef.setInput('supportsManagedExternalPlayers', true);
        fixture.detectChanges();

        expect(
            queryByTestId('external-player-double-click-setting')
        ).toBeNull();
    });

    it.each([VideoPlayer.MPV, VideoPlayer.VLC])(
        'labels the double-click option as external-player behavior when managed players are supported for %s',
        (player) => {
            fixture.componentRef.setInput('form', createForm(player));
            fixture.componentRef.setInput('isDesktop', true);
            fixture.componentRef.setInput(
                'supportsManagedExternalPlayers',
                true
            );
            fixture.detectChanges();

            expect(
                queryByTestId('external-player-double-click-setting')
            ).not.toBeNull();
            expect(fixture.nativeElement.textContent).toContain(
                'SETTINGS.OPEN_EXTERNAL_PLAYER_ON_DOUBLE_CLICK'
            );
        }
    );

    it('updates the double-click option visibility when the selected player changes', () => {
        const form = createForm();
        fixture.componentRef.setInput('form', form);
        fixture.componentRef.setInput('isDesktop', true);
        fixture.componentRef.setInput('supportsManagedExternalPlayers', true);
        fixture.detectChanges();

        expect(
            queryByTestId('external-player-double-click-setting')
        ).toBeNull();

        form.controls['player'].setValue(VideoPlayer.MPV);
        fixture.detectChanges();

        expect(
            queryByTestId('external-player-double-click-setting')
        ).not.toBeNull();
    });

    it('offers automatic Xtream stream format selection', async () => {
        fixture.detectChanges();

        fixture.nativeElement
            .querySelector('[data-test-id="select-stream-format"]')
            .click();
        fixture.detectChanges();
        await fixture.whenStable();

        const option = document.body.querySelector('[data-test-id="auto"]');

        expect(option).not.toBeNull();
        expect(option?.textContent).toContain('auto');
    });

    it.each([
        VideoPlayer.VideoJs,
        VideoPlayer.Html5Player,
        VideoPlayer.ArtPlayer,
    ])('shows shared web controls for %s', (player) => {
        fixture.componentRef.setInput('form', createForm(player));
        fixture.detectChanges();

        expect(
            queryByTestId('web-player-shared-controls-setting')
        ).not.toBeNull();
    });

    it.each([VideoPlayer.EmbeddedMpv, VideoPlayer.MPV, VideoPlayer.VLC])(
        'hides shared web controls for %s',
        (player) => {
            fixture.componentRef.setInput('form', createForm(player));
            fixture.detectChanges();

            expect(
                queryByTestId('web-player-shared-controls-setting')
            ).toBeNull();
        }
    );

    it('binds the shared web controls switch to the settings form', () => {
        const form = createForm();
        form.controls['webPlayerSharedControls'].setValue(true);
        fixture.componentRef.setInput('form', form);
        fixture.detectChanges();

        const toggle = (
            fixture.nativeElement as HTMLElement
        ).querySelector<HTMLButtonElement>(
            '[data-test-id="web-player-shared-controls-toggle"] button[role="switch"]'
        );

        expect(toggle?.getAttribute('aria-checked')).toBe('true');
    });

    it('labels the rendered shared web controls switch', () => {
        fixture.detectChanges();

        const toggle = (
            fixture.nativeElement as HTMLElement
        ).querySelector<HTMLButtonElement>(
            '[data-test-id="web-player-shared-controls-toggle"] button[role="switch"]'
        );

        expect(toggle?.getAttribute('aria-label')).toBe(
            WEB_PLAYER_SHARED_CONTROLS_LABEL
        );
    });

    it('keeps the double-click option visible when path settings are unavailable', () => {
        fixture.componentRef.setInput('form', createForm(VideoPlayer.MPV));
        fixture.componentRef.setInput('isDesktop', true);
        fixture.componentRef.setInput('supportsManagedExternalPlayers', true);
        fixture.componentRef.setInput(
            'supportsExternalPlayerPathSettings',
            false
        );
        fixture.detectChanges();

        expect(
            queryByTestId('external-player-double-click-setting')
        ).not.toBeNull();
        expect(fixture.nativeElement.textContent).not.toContain(
            MPV_PATH_DESCRIPTION
        );
        expect(queryByTestId('mpv-compatible-player-tip')).toBeNull();
    });

    it.each<[string, boolean, boolean, boolean, boolean]>([
        ['shows the available desktop engine', true, true, false, true],
        ['keeps a saved compatibility mode clearable', true, false, true, true],
        [
            'hides a saved compatibility mode in the PWA',
            false,
            false,
            true,
            false,
        ],
    ])(
        '%s',
        (_description, isDesktop, frameCopyAvailable, stored, expected) => {
            const form = createForm();
            form.controls['embeddedMpvNativeView'].setValue(stored);
            fixture.componentRef.setInput('form', form);
            fixture.componentRef.setInput('isDesktop', isDesktop);
            fixture.componentRef.setInput(
                'frameCopyAvailable',
                frameCopyAvailable
            );
            fixture.detectChanges();

            const setting = queryByTestId('embedded-mpv-native-view-setting');
            expect(Boolean(setting)).toBe(expected);
        }
    );

    it.each<[string, VideoPlayer, boolean, boolean, boolean, boolean]>([
        [
            'frame-copy runs and is wanted',
            VideoPlayer.EmbeddedMpv,
            true,
            false,
            true,
            false,
        ],
        [
            'compatibility mode is saved',
            VideoPlayer.EmbeddedMpv,
            true,
            true,
            true,
            true,
        ],
        [
            'native-view runs and is wanted',
            VideoPlayer.EmbeddedMpv,
            true,
            true,
            false,
            false,
        ],
        [
            'frame-copy is wanted',
            VideoPlayer.EmbeddedMpv,
            true,
            false,
            false,
            true,
        ],
        [
            'frame-copy is not available',
            VideoPlayer.EmbeddedMpv,
            false,
            true,
            false,
            false,
        ],
        // The app starts with frame-copy only for Embedded MPV users.
        [
            'another player is selected',
            VideoPlayer.VideoJs,
            true,
            false,
            false,
            false,
        ],
    ])(
        'restart chip: %s',
        (_description, player, available, nativeView, active, expected) => {
            const form = createForm(player);
            for (const control of [
                'embeddedMpvExtraOptions',
                'embeddedMpvScreenResolution',
                'embeddedMpvAutoReconnect',
            ]) {
                form.addControl(control, new FormControl(''));
            }
            form.controls['embeddedMpvNativeView'].setValue(nativeView);
            fixture.componentRef.setInput('form', form);
            fixture.componentRef.setInput('isDesktop', true);
            fixture.componentRef.setInput('frameCopyAvailable', available);
            fixture.componentRef.setInput('frameCopyActive', active);
            fixture.detectChanges();

            const chip = queryByTestId(
                'embedded-mpv-native-view-setting'
            )?.querySelector('.settings-chip');
            expect(Boolean(chip)).toBe(expected);
        }
    );

    it('shows the recording folder setting only in desktop builds', () => {
        fixture.componentRef.setInput('isDesktop', true);
        fixture.detectChanges();

        expect(queryByTestId('recording-folder-setting')).not.toBeNull();

        fixture.componentRef.setInput('isDesktop', false);
        fixture.detectChanges();

        expect(queryByTestId('recording-folder-setting')).toBeNull();
    });

    it('says what an empty player path or recording folder falls back to', () => {
        fixture.componentRef.setInput('form', createForm(VideoPlayer.MPV));
        fixture.componentRef.setInput('isDesktop', true);
        fixture.componentRef.setInput(
            'supportsExternalPlayerPathSettings',
            true
        );
        fixture.detectChanges();

        const placeholder = (selector: string) =>
            (fixture.nativeElement.querySelector(selector) as HTMLInputElement)
                .placeholder;
        expect(placeholder('#mpvPlayerPath')).toBe('Detected automatically');
        expect(placeholder('#recordingFolder')).toBe('System Downloads folder');
    });

    it('shows MPV bundle guidance and the IINA executable tip for desktop MPV playback', () => {
        fixture.componentRef.setInput('form', createForm(VideoPlayer.MPV));
        fixture.componentRef.setInput('isDesktop', true);
        fixture.componentRef.setInput(
            'supportsExternalPlayerPathSettings',
            true
        );
        fixture.detectChanges();

        expect(fixture.nativeElement.textContent).toContain(
            MPV_PATH_DESCRIPTION
        );
        expect(queryByTestId('mpv-compatible-player-tip')).not.toBeNull();
        expect(fixture.nativeElement.textContent).toContain(
            MPV_COMPATIBLE_PLAYER_TIP
        );
    });

    it('hides MPV path guidance and the IINA executable tip when path settings are unsupported', () => {
        fixture.componentRef.setInput('form', createForm(VideoPlayer.MPV));
        fixture.componentRef.setInput('isDesktop', true);
        fixture.componentRef.setInput('supportsManagedExternalPlayers', true);
        fixture.componentRef.setInput(
            'supportsExternalPlayerPathSettings',
            false
        );
        fixture.detectChanges();

        expect(fixture.nativeElement.textContent).not.toContain(
            MPV_PATH_DESCRIPTION
        );
        expect(fixture.nativeElement.textContent).not.toContain(
            MPV_COMPATIBLE_PLAYER_TIP
        );
        expect(queryByTestId('mpv-compatible-player-tip')).toBeNull();
    });

    it('shows VLC bundle guidance without the IINA tip for desktop VLC playback', () => {
        fixture.componentRef.setInput('form', createForm(VideoPlayer.VLC));
        fixture.componentRef.setInput('isDesktop', true);
        fixture.componentRef.setInput(
            'supportsExternalPlayerPathSettings',
            true
        );
        fixture.detectChanges();

        expect(fixture.nativeElement.textContent).toContain(
            VLC_PATH_DESCRIPTION
        );
        expect(queryByTestId('mpv-compatible-player-tip')).toBeNull();
        expect(fixture.nativeElement.textContent).not.toContain(
            MPV_COMPATIBLE_PLAYER_TIP
        );
    });

    it('hides VLC path guidance when path settings are unsupported', () => {
        fixture.componentRef.setInput('form', createForm(VideoPlayer.VLC));
        fixture.componentRef.setInput('isDesktop', true);
        fixture.componentRef.setInput('supportsManagedExternalPlayers', true);
        fixture.componentRef.setInput(
            'supportsExternalPlayerPathSettings',
            false
        );
        fixture.detectChanges();

        expect(fixture.nativeElement.textContent).not.toContain(
            VLC_PATH_DESCRIPTION
        );
        expect(queryByTestId('mpv-compatible-player-tip')).toBeNull();
    });

    it('does not show external-player path guidance for embedded players', () => {
        fixture.componentRef.setInput('isDesktop', true);
        fixture.componentRef.setInput(
            'supportsExternalPlayerPathSettings',
            true
        );
        fixture.detectChanges();

        expect(fixture.nativeElement.textContent).not.toContain(
            MPV_PATH_DESCRIPTION
        );
        expect(fixture.nativeElement.textContent).not.toContain(
            VLC_PATH_DESCRIPTION
        );
        expect(queryByTestId('mpv-compatible-player-tip')).toBeNull();
    });

    it('shows MPV command-line arguments only when MPV is selected', () => {
        fixture.componentRef.setInput('form', createForm(VideoPlayer.MPV));
        fixture.componentRef.setInput('isDesktop', true);
        fixture.componentRef.setInput(
            'supportsExternalPlayerPathSettings',
            true
        );
        fixture.detectChanges();

        expect(queryByTestId('mpv-player-arguments-setting')).not.toBeNull();
        expect(queryByTestId('vlc-player-arguments-setting')).toBeNull();
        expect(fixture.nativeElement.textContent).toContain(
            'SETTINGS.MPV_PLAYER_ARGUMENTS_LABEL'
        );
        expect(
            (
                fixture.nativeElement as HTMLElement
            ).querySelector<HTMLTextAreaElement>('#mpvPlayerArguments')
                ?.placeholder
        ).toBe(MPV_ARGUMENTS_PLACEHOLDER);
    });

    it('shows VLC command-line arguments only when VLC is selected', () => {
        fixture.componentRef.setInput('form', createForm(VideoPlayer.VLC));
        fixture.componentRef.setInput('isDesktop', true);
        fixture.componentRef.setInput(
            'supportsExternalPlayerPathSettings',
            true
        );
        fixture.detectChanges();

        expect(queryByTestId('vlc-player-arguments-setting')).not.toBeNull();
        expect(queryByTestId('mpv-player-arguments-setting')).toBeNull();
        expect(fixture.nativeElement.textContent).toContain(
            'SETTINGS.VLC_PLAYER_ARGUMENTS_LABEL'
        );
        expect(
            (
                fixture.nativeElement as HTMLElement
            ).querySelector<HTMLTextAreaElement>('#vlcPlayerArguments')
                ?.placeholder
        ).toBe(VLC_ARGUMENTS_PLACEHOLDER);
    });

    it.each([
        VideoPlayer.VideoJs,
        VideoPlayer.Html5Player,
        VideoPlayer.ArtPlayer,
    ])(
        'offers the fullscreen channel panel toggle for web player %s with shared controls',
        (player) => {
            const form = createForm(player);
            form.get('webPlayerSharedControls')?.setValue(true);
            fixture.componentRef.setInput('form', form);
            fixture.detectChanges();

            expect(
                queryByTestId('fullscreen-channel-panel-setting')
            ).not.toBeNull();
        }
    );

    it('offers the fullscreen channel panel toggle for Embedded MPV regardless of the web preference', () => {
        fixture.componentRef.setInput(
            'form',
            createForm(VideoPlayer.EmbeddedMpv)
        );
        fixture.detectChanges();

        expect(
            queryByTestId('fullscreen-channel-panel-setting')
        ).not.toBeNull();
    });

    it('offers the up next card toggle for Embedded MPV only under the frame-copy engine', () => {
        // The native-view engine never mounts the shared controls.
        fixture.componentRef.setInput(
            'form',
            createForm(VideoPlayer.EmbeddedMpv)
        );
        fixture.detectChanges();
        expect(queryByTestId('player-up-next-card-setting')).toBeNull();

        fixture.componentRef.setInput('frameCopyActive', true);
        fixture.detectChanges();
        expect(queryByTestId('player-up-next-card-setting')).not.toBeNull();
    });

    it('offers "Skip intro" wherever the shared controls run, with auto-skip under it', () => {
        const form = createForm(VideoPlayer.EmbeddedMpv);
        fixture.componentRef.setInput('form', form);
        fixture.detectChanges();
        expect(queryByTestId('player-skip-intro-setting')).toBeNull();

        fixture.componentRef.setInput('frameCopyActive', true);
        fixture.detectChanges();
        expect(queryByTestId('player-skip-intro-setting')).not.toBeNull();
        expect(queryByTestId('player-auto-skip-intro-setting')).not.toBeNull();

        form.get('playerSkipIntro')?.setValue(false);
        fixture.detectChanges();
        expect(queryByTestId('player-auto-skip-intro-setting')).toBeNull();
        expect(queryByTestId('player-skip-intro-online-setting')).toBeNull();

        const web = createForm(VideoPlayer.VideoJs);
        web.get('webPlayerSharedControls')?.setValue(true);
        fixture.componentRef.setInput('form', web);
        fixture.detectChanges();
        expect(queryByTestId('player-skip-intro-setting')).not.toBeNull();
    });

    it('shows the online intro lookup as off until answered and saves the switch', () => {
        const form = createForm(VideoPlayer.VideoJs);
        form.get('webPlayerSharedControls')?.setValue(true);
        fixture.componentRef.setInput('form', form);
        fixture.detectChanges();
        const toggle = () =>
            queryByTestId('player-skip-intro-online-toggle')?.querySelector(
                '[role="switch"]'
            ) as HTMLButtonElement;

        expect(toggle().getAttribute('aria-checked')).toBe('false');
        expect(form.get('playerSkipIntroOnline')?.value).toBe('ask');

        toggle().click();
        fixture.detectChanges();
        expect(form.get('playerSkipIntroOnline')?.value).toBe('on');
        expect(form.get('playerSkipIntroOnline')?.dirty).toBe(true);

        toggle().click();
        fixture.detectChanges();
        expect(form.get('playerSkipIntroOnline')?.value).toBe('off');
    });

    it('offers the screen-resolution rendering toggle only under the frame-copy engine', () => {
        const form = createForm(VideoPlayer.EmbeddedMpv);
        form.addControl('embeddedMpvExtraOptions', new FormControl(''));
        form.addControl('embeddedMpvAutoReconnect', new FormControl(true));
        form.addControl('embeddedMpvScreenResolution', new FormControl(false));
        fixture.componentRef.setInput('isDesktop', true);
        fixture.componentRef.setInput('form', form);
        fixture.detectChanges();
        expect(
            queryByTestId('embedded-mpv-screen-resolution-setting')
        ).toBeNull();

        fixture.componentRef.setInput('frameCopyActive', true);
        fixture.detectChanges();
        expect(
            queryByTestId('embedded-mpv-screen-resolution-setting')
        ).not.toBeNull();
    });

    it('hides the fullscreen channel panel toggle for a web player on the legacy vendor chrome', () => {
        // The vendor chrome fullscreens the engine's own element, outside
        // which the panel cannot render, so the toggle would do nothing.
        const form = createForm(VideoPlayer.VideoJs);
        form.get('webPlayerSharedControls')?.setValue(false);
        fixture.componentRef.setInput('form', form);
        fixture.detectChanges();

        expect(queryByTestId('fullscreen-channel-panel-setting')).toBeNull();
        expect(queryByTestId('player-up-next-card-setting')).toBeNull();
    });

    it.each([VideoPlayer.MPV, VideoPlayer.VLC])(
        'hides the fullscreen channel panel toggle for external player %s',
        (player) => {
            const form = createForm(player);
            form.get('webPlayerSharedControls')?.setValue(true);
            fixture.componentRef.setInput('form', form);
            fixture.detectChanges();

            expect(
                queryByTestId('fullscreen-channel-panel-setting')
            ).toBeNull();
        }
    );
});

function createForm(player = VideoPlayer.VideoJs): FormGroup {
    return new FormGroup({
        player: new FormControl(player),
        webPlayerSharedControls: new FormControl(false),
        miniPlayerEnabled: new FormControl(false),
        playerAmbientMode: new FormControl(false),
        playerSkipIntro: new FormControl(true),
        playerAutoSkipIntro: new FormControl(false),
        playerAudioLanguage: new FormControl(''),
        playerSubtitleLanguage: new FormControl(''),
        playerRememberTrackLanguage: new FormControl(true),
        playerSkipIntroOnline: new FormControl('ask'),
        detailTrailerBackdrop: new FormControl(false),
        showCaptions: new FormControl(false),
        playerUpNextRail: new FormControl(true),
        seriesAutoplay: new FormControl(true),
        playerUpNextCard: new FormControl(true),
        fullscreenChannelPanel: new FormControl(true),
        streamFormat: new FormControl(StreamFormat.AutoStreamFormat),
        openStreamOnDoubleClick: new FormControl(false),
        showExternalPlaybackBar: new FormControl(true),
        embeddedMpvNativeView: new FormControl(false),
        mpvPlayerPath: new FormControl(''),
        mpvPlayerArguments: new FormControl(''),
        mpvReuseInstance: new FormControl(false),
        vlcPlayerPath: new FormControl(''),
        vlcPlayerArguments: new FormControl(''),
        vlcReuseInstance: new FormControl(false),
        recordingFolder: new FormControl(''),
        vodAutoFailover: new FormControl(false),
    });
}
