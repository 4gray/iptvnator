import { Theme } from './theme.enum';

export const THEME_PRESETS = [
    { value: Theme.LightTheme, id: 'light', mode: 'light' },
    { value: Theme.DarkTheme, id: 'dark', mode: 'dark' },
    { value: Theme.CreamTheme, id: 'cream', mode: 'light' },
    { value: Theme.MochaTheme, id: 'mocha', mode: 'dark' },
    { value: Theme.NightOwlTheme, id: 'night-owl', mode: 'dark' },
    { value: Theme.BlackOledTheme, id: 'black-oled', mode: 'dark' },
    { value: Theme.HighContrastTheme, id: 'high-contrast', mode: 'dark' },
    // Editor and terminal colour schemes (apps/web/src/_editor-themes.scss).
    {
        value: Theme.CatppuccinLatteTheme,
        id: 'catppuccin-latte',
        mode: 'light',
    },
    { value: Theme.GruvboxLightTheme, id: 'gruvbox-light', mode: 'light' },
    { value: Theme.RosePineDawnTheme, id: 'rose-pine-dawn', mode: 'light' },
    { value: Theme.CatppuccinMochaTheme, id: 'catppuccin-mocha', mode: 'dark' },
    {
        value: Theme.CatppuccinMacchiatoTheme,
        id: 'catppuccin-macchiato',
        mode: 'dark',
    },
    {
        value: Theme.CatppuccinFrappeTheme,
        id: 'catppuccin-frappe',
        mode: 'dark',
    },
    { value: Theme.TokyoNightTheme, id: 'tokyo-night', mode: 'dark' },
    {
        value: Theme.TokyoNightStormTheme,
        id: 'tokyo-night-storm',
        mode: 'dark',
    },
    { value: Theme.DraculaTheme, id: 'dracula', mode: 'dark' },
    { value: Theme.NordTheme, id: 'nord', mode: 'dark' },
    { value: Theme.GruvboxDarkTheme, id: 'gruvbox-dark', mode: 'dark' },
    { value: Theme.RosePineTheme, id: 'rose-pine', mode: 'dark' },
    { value: Theme.RosePineMoonTheme, id: 'rose-pine-moon', mode: 'dark' },
    { value: Theme.MonokaiTheme, id: 'monokai', mode: 'dark' },
    { value: Theme.EverforestTheme, id: 'everforest', mode: 'dark' },
    { value: Theme.KanagawaTheme, id: 'kanagawa', mode: 'dark' },
] as const;

export interface ThemePreset {
    readonly value: (typeof THEME_PRESETS)[number]['value'];
    readonly id: (typeof THEME_PRESETS)[number]['id'];
    readonly mode: (typeof THEME_PRESETS)[number]['mode'];
}

export function normalizeTheme(value: unknown): Theme {
    return value === Theme.SystemTheme ||
        THEME_PRESETS.some((preset) => preset.value === value)
        ? (value as Theme)
        : Theme.SystemTheme;
}

export function resolveThemePreset(
    value: unknown,
    systemDark = false
): ThemePreset {
    return (
        THEME_PRESETS.find((preset) => preset.value === value) ??
        THEME_PRESETS[systemDark ? 1 : 0]
    );
}

export type ThemeMode = ThemePreset['mode'];

/**
 * The preset "System" shows while the device uses `mode`: a saved preset of
 * that mode, otherwise the original Light or Dark.
 */
export function normalizeSystemTheme(value: unknown, mode: ThemeMode): Theme {
    const preset = THEME_PRESETS.find(
        (candidate) => candidate.value === value && candidate.mode === mode
    );
    if (preset) return preset.value as Theme;
    return mode === 'dark' ? Theme.DarkTheme : Theme.LightTheme;
}
