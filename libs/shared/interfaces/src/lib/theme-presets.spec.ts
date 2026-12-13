import { Theme } from './theme.enum';
import {
    normalizeSystemTheme,
    normalizeTheme,
    resolveThemePreset,
    THEME_PRESETS,
} from './theme-presets';

describe('theme presets', () => {
    it('keeps the saved theme values stable', () => {
        expect(Theme).toEqual({
            DarkTheme: 'DARK_THEME',
            LightTheme: 'LIGHT_THEME',
            SystemTheme: 'SYSTEM_THEME',
            CreamTheme: 'CREAM_THEME',
            MochaTheme: 'MOCHA_THEME',
            NightOwlTheme: 'NIGHT_OWL_THEME',
            BlackOledTheme: 'BLACK_OLED_THEME',
            HighContrastTheme: 'HIGH_CONTRAST_THEME',
            CatppuccinLatteTheme: 'CATPPUCCIN_LATTE_THEME',
            GruvboxLightTheme: 'GRUVBOX_LIGHT_THEME',
            RosePineDawnTheme: 'ROSE_PINE_DAWN_THEME',
            CatppuccinMochaTheme: 'CATPPUCCIN_MOCHA_THEME',
            TokyoNightTheme: 'TOKYO_NIGHT_THEME',
            DraculaTheme: 'DRACULA_THEME',
            NordTheme: 'NORD_THEME',
            GruvboxDarkTheme: 'GRUVBOX_DARK_THEME',
            RosePineTheme: 'ROSE_PINE_THEME',
            MonokaiTheme: 'MONOKAI_THEME',
            CatppuccinFrappeTheme: 'CATPPUCCIN_FRAPPE_THEME',
            CatppuccinMacchiatoTheme: 'CATPPUCCIN_MACCHIATO_THEME',
            RosePineMoonTheme: 'ROSE_PINE_MOON_THEME',
            TokyoNightStormTheme: 'TOKYO_NIGHT_STORM_THEME',
            EverforestTheme: 'EVERFOREST_THEME',
            KanagawaTheme: 'KANAGAWA_THEME',
        });
    });

    it('lists each concrete preset with its compatibility mode', () => {
        expect(THEME_PRESETS).toEqual([
            { value: Theme.LightTheme, id: 'light', mode: 'light' },
            { value: Theme.DarkTheme, id: 'dark', mode: 'dark' },
            { value: Theme.CreamTheme, id: 'cream', mode: 'light' },
            { value: Theme.MochaTheme, id: 'mocha', mode: 'dark' },
            { value: 'NIGHT_OWL_THEME', id: 'night-owl', mode: 'dark' },
            { value: 'BLACK_OLED_THEME', id: 'black-oled', mode: 'dark' },
            {
                value: 'HIGH_CONTRAST_THEME',
                id: 'high-contrast',
                mode: 'dark',
            },
            ...[
                ['CATPPUCCIN_LATTE_THEME', 'catppuccin-latte', 'light'],
                ['GRUVBOX_LIGHT_THEME', 'gruvbox-light', 'light'],
                ['ROSE_PINE_DAWN_THEME', 'rose-pine-dawn', 'light'],
                ['CATPPUCCIN_MOCHA_THEME', 'catppuccin-mocha', 'dark'],
                ['CATPPUCCIN_MACCHIATO_THEME', 'catppuccin-macchiato', 'dark'],
                ['CATPPUCCIN_FRAPPE_THEME', 'catppuccin-frappe', 'dark'],
                ['TOKYO_NIGHT_THEME', 'tokyo-night', 'dark'],
                ['TOKYO_NIGHT_STORM_THEME', 'tokyo-night-storm', 'dark'],
                ['DRACULA_THEME', 'dracula', 'dark'],
                ['NORD_THEME', 'nord', 'dark'],
                ['GRUVBOX_DARK_THEME', 'gruvbox-dark', 'dark'],
                ['ROSE_PINE_THEME', 'rose-pine', 'dark'],
                ['ROSE_PINE_MOON_THEME', 'rose-pine-moon', 'dark'],
                ['MONOKAI_THEME', 'monokai', 'dark'],
                ['EVERFOREST_THEME', 'everforest', 'dark'],
                ['KANAGAWA_THEME', 'kanagawa', 'dark'],
            ].map(([value, id, mode]) => ({ value, id, mode })),
        ]);
    });

    it.each(Object.values(Theme))('preserves the saved value %s', (theme) => {
        expect(normalizeTheme(theme)).toBe(theme);
    });

    it.each([undefined, null, '', 'UNKNOWN_THEME', 1, {}])(
        'normalizes unknown value %p to System',
        (value) => {
            expect(normalizeTheme(value)).toBe(Theme.SystemTheme);
        }
    );

    it.each([
        [Theme.SystemTheme, false, 'light'],
        [Theme.SystemTheme, true, 'dark'],
        ['UNKNOWN_THEME', false, 'light'],
        ['UNKNOWN_THEME', true, 'dark'],
        [Theme.LightTheme, true, 'light'],
        [Theme.DarkTheme, false, 'dark'],
        ['CREAM_THEME', true, 'cream'],
        ['MOCHA_THEME', false, 'mocha'],
        ['NIGHT_OWL_THEME', false, 'night-owl'],
        ['NIGHT_OWL_THEME', true, 'night-owl'],
        ['BLACK_OLED_THEME', false, 'black-oled'],
        ['BLACK_OLED_THEME', true, 'black-oled'],
    ])('resolves %p with system dark %p to %s', (value, systemDark, id) => {
        expect(resolveThemePreset(value, systemDark as boolean).id).toBe(id);
    });

    it('defaults System to the light preset when no OS preference exists', () => {
        expect(resolveThemePreset(Theme.SystemTheme)).toBe(THEME_PRESETS[0]);
    });
});

describe('system theme pair', () => {
    it.each([
        [Theme.CreamTheme, 'light', Theme.CreamTheme],
        [Theme.BlackOledTheme, 'dark', Theme.BlackOledTheme],
        // A preset of the other mode, System itself or junk falls back.
        [Theme.MochaTheme, 'light', Theme.LightTheme],
        [Theme.CreamTheme, 'dark', Theme.DarkTheme],
        [Theme.SystemTheme, 'dark', Theme.DarkTheme],
        [undefined, 'light', Theme.LightTheme],
        ['NOPE', 'dark', Theme.DarkTheme],
    ] as const)('normalizes %p for %s mode to %p', (value, mode, expected) => {
        expect(normalizeSystemTheme(value, mode)).toBe(expected);
    });
});
