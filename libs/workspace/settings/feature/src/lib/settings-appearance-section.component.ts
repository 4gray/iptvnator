import {
    ChangeDetectionStrategy,
    Component,
    computed,
    inject,
    input,
    output,
    ViewEncapsulation,
} from '@angular/core';
import { toObservable, toSignal } from '@angular/core/rxjs-interop';
import { FormGroup, ReactiveFormsModule } from '@angular/forms';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatSelectModule } from '@angular/material/select';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { TranslateModule } from '@ngx-translate/core';
import { provideFormFieldDefaults } from '@iptvnator/ui/components/form-field-defaults';
import {
    CoverSize,
    resolveThemeAccentHex,
    Theme,
    THEME_PRESETS,
    ThemeAccent,
    ThemeMode,
} from '@iptvnator/shared/interfaces';
import {
    RadioGroupDirective,
    RadioOptionDirective,
} from '@iptvnator/ui/components/radio-group';
import { map, startWith, switchMap } from 'rxjs';
import {
    SettingsService,
    deriveThemeAccentTokens,
    readThemeAccentSurfaces,
} from '@iptvnator/workspace/runtime/data-access';
import { SETTINGS_THEME_ACCENT_OPTIONS } from './settings-options';
import { CoverSizeOption, ThemeOption } from './settings.models';
import { markSectionForCheckOnFormEvents } from './settings-section-form-render';
import { FieldComponent } from '@iptvnator/ui/components/form-field';

/** Utility presets listed after the colour schemes. */
const SPECIAL_THEME_PRESETS: readonly string[] = [
    'black-oled',
    'high-contrast',
];
const presetMode = (id: string | undefined) =>
    THEME_PRESETS.find((preset) => preset.id === id)?.mode;

@Component({
    selector: 'app-settings-appearance-section',
    providers: [provideFormFieldDefaults()],
    imports: [
        FieldComponent,
        ReactiveFormsModule,
        MatFormFieldModule,
        MatIconModule,
        MatSelectModule,
        MatSlideToggleModule,
        TranslateModule,
        RadioGroupDirective,
        RadioOptionDirective,
    ],
    templateUrl: './settings-appearance-section.component.html',
    styleUrls: ['./_theme-picker.scss'],
    encapsulation: ViewEncapsulation.None,
    changeDetection: ChangeDetectionStrategy.OnPush,
    host: { style: 'display: contents' },
})
export class SettingsAppearanceSectionComponent {
    readonly form = input.required<FormGroup>();
    readonly themeOptions = input.required<ThemeOption[]>();
    readonly coverSizeOptions = input.required<CoverSizeOption[]>();
    /** Desktop only: elsewhere no movie page offers the grouped versions. */
    readonly supportsVodMultiSource = input(false);
    readonly selectTheme = output<Theme>();
    readonly selectSystemTheme = output<{ mode: ThemeMode; theme: Theme }>();
    readonly selectThemeAccent = output<ThemeAccent | null>();
    readonly selectCoverSize = output<CoverSize>();

    readonly systemTheme = Theme.SystemTheme;

    readonly systemOption = computed(() =>
        this.themeOptions().find((option) => !option.presetId)
    );

    /** Presets grouped as the picker shows them: light, dark, special. */
    readonly themeGroups = computed(() => {
        const presets = this.themeOptions().filter((option) => option.presetId);
        const special = (option: ThemeOption) =>
            SPECIAL_THEME_PRESETS.includes(option.presetId ?? '');
        return [
            {
                id: 'light',
                labelKey: 'THEMES.GROUP_LIGHT',
                options: presets.filter(
                    (option) => presetMode(option.presetId) === 'light'
                ),
            },
            {
                id: 'dark',
                labelKey: 'THEMES.GROUP_DARK',
                options: presets.filter(
                    (option) =>
                        presetMode(option.presetId) === 'dark' &&
                        !special(option)
                ),
            },
            {
                id: 'special',
                labelKey: 'THEMES.GROUP_SPECIAL',
                options: presets.filter(special),
            },
        ];
    });

    /** The presets System can show in each device mode. */
    readonly systemPairRows = computed(() =>
        (['light', 'dark'] as const).map((mode) => ({
            mode,
            control: mode === 'dark' ? 'systemDarkTheme' : 'systemLightTheme',
            labelKey:
                mode === 'dark'
                    ? 'THEMES.SYSTEM_DARK_PAIR'
                    : 'THEMES.SYSTEM_LIGHT_PAIR',
            // In the picker's order: the special presets come last.
            options: ([] as ThemeOption[])
                .concat(...this.themeGroups().map((group) => group.options))
                .filter((option) => presetMode(option.presetId) === mode),
        }))
    );

    private readonly settingsService = inject(SettingsService);
    readonly appliedThemePresetId = this.settingsService.appliedThemePresetId;

    private readonly selectedAccent = toSignal(
        toObservable(this.form).pipe(
            switchMap((form) => form.valueChanges.pipe(startWith(form.value))),
            map((value) => (value?.themeAccent ?? null) as ThemeAccent | null)
        ),
        { initialValue: null }
    );

    /**
     * Each swatch in the colour the accent takes on the theme on screen, so
     * the row previews what selecting it does (darker on light themes).
     */
    readonly accentSwatches = computed(() => {
        this.appliedThemePresetId();
        const selected = this.selectedAccent();
        const surfaces = readThemeAccentSurfaces(
            getComputedStyle(document.body)
        );
        return SETTINGS_THEME_ACCENT_OPTIONS.map((option) => {
            const hex = resolveThemeAccentHex(option.value);
            return {
                ...option,
                id: option.value ?? 'theme',
                selected: option.value === selected,
                color:
                    hex && surfaces
                        ? (deriveThemeAccentTokens(hex, surfaces)[
                              '--app-selection-color'
                          ] ?? hex)
                        : hex,
            };
        });
    });

    readonly selectedAccentLabelKey = computed(
        () =>
            this.accentSwatches().find((swatch) => swatch.selected)?.labelKey ??
            ''
    );

    constructor() {
        markSectionForCheckOnFormEvents(this.form);
    }
}
