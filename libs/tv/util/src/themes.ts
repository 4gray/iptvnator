/**
 * TV colour themes. Graphite is the default and lives in `tokens.css`; the
 * others are the dark presets of the main app (`_editor-themes.scss`) mapped
 * onto the TV tokens: page, surface, control and hover steps come from the
 * scheme's own UI palette, the focus plate is its text colour lifted toward
 * white. `themes.test.ts` holds every theme to the contrast the TV needs.
 */
const tvThemeIds = [
    'graphite',
    'catppuccin-mocha',
    'tokyo-night',
    'dracula',
    'nord',
    'gruvbox-dark',
    'rose-pine',
] as const;
export type TvTheme = (typeof tvThemeIds)[number];

/** The colour tokens a theme sets; `-rgb` channels are derived on apply. */
export const tvThemeTokens = [
    '--tv-bg',
    '--tv-surface',
    '--tv-control',
    '--tv-control-hover',
    '--tv-raised',
    '--tv-field-line',
    '--tv-text',
    '--tv-muted',
    '--tv-accent',
    '--tv-on-accent',
    '--tv-line',
    '--tv-scroll-thumb',
    '--tv-selected',
    '--tv-focus-bg',
    '--tv-on-focus',
    '--tv-on-focus-muted',
] as const;
type Palette = Record<(typeof tvThemeTokens)[number], string>;

export const tvThemes: { id: TvTheme; label: string; palette?: Palette }[] = [
    { id: 'graphite', label: 'Graphite' },
    {
        id: 'catppuccin-mocha',
        label: 'Catppuccin Mocha',
        palette: {
            '--tv-bg': '#11111b',
            '--tv-surface': '#1e1e2e',
            '--tv-control': '#313244',
            '--tv-control-hover': '#3b3d50',
            '--tv-raised': '#47425d',
            '--tv-field-line': '#55596e',
            '--tv-text': '#cdd6f4',
            '--tv-muted': '#bac2de',
            '--tv-accent': '#cba6f7',
            '--tv-on-accent': '#100d14',
            '--tv-line': '#37394b',
            '--tv-scroll-thumb': '#72778e',
            '--tv-selected': '#4d4f64',
            '--tv-focus-bg': '#dee4f8',
            '--tv-on-focus': '#11111b',
            '--tv-on-focus-muted': '#4e505d',
        },
    },
    {
        id: 'tokyo-night',
        label: 'Tokyo Night',
        palette: {
            '--tv-bg': '#16161e',
            '--tv-surface': '#1a1b26',
            '--tv-control': '#24283b',
            '--tv-control-hover': '#292e42',
            '--tv-raised': '#303955',
            '--tv-field-line': '#444a62',
            '--tv-text': '#c0caf5',
            '--tv-muted': '#a9b1d6',
            '--tv-accent': '#7aa2f7',
            '--tv-on-accent': '#0a0d14',
            '--tv-line': '#2a2e42',
            '--tv-scroll-thumb': '#626986',
            '--tv-selected': '#3b4157',
            '--tv-focus-bg': '#d6ddf8',
            '--tv-on-focus': '#16161e',
            '--tv-on-focus-muted': '#50525f',
        },
    },
    {
        id: 'dracula',
        label: 'Dracula',
        palette: {
            '--tv-bg': '#191a21',
            '--tv-surface': '#282a36',
            '--tv-control': '#343746',
            '--tv-control-hover': '#44475a',
            '--tv-raised': '#47445f',
            '--tv-field-line': '#646775',
            '--tv-text': '#f8f8f2',
            '--tv-muted': '#c0c4d8',
            '--tv-accent': '#bd93f9',
            '--tv-on-accent': '#0f0c14',
            '--tv-line': '#3c3f4d',
            '--tv-scroll-thumb': '#888a94',
            '--tv-selected': '#5a5c6c',
            '--tv-focus-bg': '#fafaf7',
            '--tv-on-focus': '#191a21',
            '--tv-on-focus-muted': '#5c5d61',
        },
    },
    {
        id: 'nord',
        label: 'Nord',
        palette: {
            '--tv-bg': '#242933',
            '--tv-surface': '#2e3440',
            '--tv-control': '#353b49',
            '--tv-control-hover': '#3b4252',
            '--tv-raised': '#414e5c',
            '--tv-field-line': '#5b616f',
            '--tv-text': '#eceff4',
            '--tv-muted': '#b8c0ce',
            '--tv-accent': '#88c0d0',
            '--tv-on-accent': '#0b0f11',
            '--tv-line': '#3c4250',
            '--tv-scroll-thumb': '#7e8490',
            '--tv-selected': '#505765',
            '--tv-focus-bg': '#f3f5f8',
            '--tv-on-focus': '#242933',
            '--tv-on-focus-muted': '#62666e',
        },
    },
    {
        id: 'gruvbox-dark',
        label: 'Gruvbox Dark',
        palette: {
            '--tv-bg': '#1d2021',
            '--tv-surface': '#282828',
            '--tv-control': '#32302f',
            '--tv-control-hover': '#3c3836',
            '--tv-raised': '#4f3b2c',
            '--tv-field-line': '#5c554c',
            '--tv-text': '#ebdbb2',
            '--tv-muted': '#bdae93',
            '--tv-accent': '#fe8019',
            '--tv-on-accent': '#140a02',
            '--tv-line': '#393734',
            '--tv-scroll-thumb': '#7e7665',
            '--tv-selected': '#514c45',
            '--tv-focus-bg': '#f2e8cd',
            '--tv-on-focus': '#1d2021',
            '--tv-on-focus-muted': '#5d5c55',
        },
    },
    {
        id: 'rose-pine',
        label: 'Rosé Pine',
        palette: {
            '--tv-bg': '#191724',
            '--tv-surface': '#1f1d2e',
            '--tv-control': '#26233a',
            '--tv-control-hover': '#2a273f',
            '--tv-raised': '#42384c',
            '--tv-field-line': '#4b4860',
            '--tv-text': '#e0def4',
            '--tv-muted': '#a6a2c0',
            '--tv-accent': '#ebbcba',
            '--tv-on-accent': '#130f0f',
            '--tv-line': '#2d2a41',
            '--tv-scroll-thumb': '#6f6d84',
            '--tv-selected': '#403d55',
            '--tv-focus-bg': '#ebeaf8',
            '--tv-on-focus': '#191724',
            '--tv-on-focus-muted': '#585664',
        },
    },
];

export const normalizeTvTheme = (value: unknown): TvTheme =>
    tvThemeIds.includes(value as TvTheme) ? (value as TvTheme) : 'graphite';

const channels = (hex: string) =>
    [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16)).join(', ');

/** The custom properties a theme puts on the root; none for Graphite. */
export function tvThemeProperties(theme: TvTheme): Record<string, string> {
    const palette = tvThemes.find(({ id }) => id === theme)?.palette;
    if (!palette) return {};
    return {
        ...palette,
        '--tv-bg-rgb': channels(palette['--tv-bg']),
        '--tv-focus-rgb': channels(palette['--tv-focus-bg']),
    };
}

/**
 * The part of an element's style a theme writes to. Declared here because
 * this library is also compiled for the web backend, without DOM types.
 */
interface TvThemeStyle {
    setProperty(name: string, value: string): void;
    removeProperty(name: string): unknown;
}

/** Apply a theme to the root element, clearing what the previous one set. */
export function applyTvTheme(theme: TvTheme, style: TvThemeStyle) {
    for (const token of [...tvThemeTokens, '--tv-bg-rgb', '--tv-focus-rgb'])
        style.removeProperty(token);
    const properties = tvThemeProperties(theme);
    for (const token of Object.keys(properties))
        style.setProperty(token, properties[token]);
}
