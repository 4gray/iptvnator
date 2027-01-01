import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { THEME_ACCENTS, THEME_PRESETS } from '@iptvnator/shared/interfaces';
import {
    contrastRatio,
    deriveThemeAccentTokens,
    readThemeAccentSurfaces,
    THEME_ACCENT_SURFACE_TOKENS,
    ThemeAccentSurfaces,
} from './theme-accent-tokens';

// The real preset surfaces, read from the palettes the app ships, so a
// palette change re-runs every contrast check below.
const PALETTES = readFileSync(
    resolve(process.cwd(), 'apps/web/src/_theme-palettes.scss'),
    'utf8'
);

// Editor presets keep their colours in one map, keyed by short names.
const EDITOR_PALETTES = readFileSync(
    resolve(process.cwd(), 'apps/web/src/_editor-themes.scss'),
    'utf8'
);
const EDITOR_KEYS: Record<string, string> = {
    '--app-widget-bg': 'widget',
    '--app-shell-bg': 'shell',
    '--app-rail-bg': 'rail',
    '--app-content-bg': 'content',
    '--app-card-hover-bg': 'hover',
    '--app-heading-color': 'heading',
    '--app-muted-color': 'muted',
    '--app-muted-on-tint-color': 'muted-on-tint',
};

const MUTED_MIX =
    /--app-muted-on-tint-color: color-mix\(\s*in srgb,\s*var\(--app-heading-color\) (\d+)%/.exec(
        PALETTES
    )?.[1];

function presetSurfaces(id: string): ThemeAccentSurfaces {
    const mixin = PALETTES.split(/^@mixin /m).find((part) =>
        part.startsWith(`${id}(`)
    );
    const entry = EDITOR_PALETTES.split(/^ {4}'/m).find((part) =>
        part.startsWith(`${id}': (`)
    );
    if (!mixin && !entry) throw new Error(`No palette for ${id}`);
    const hex = (token: string) =>
        (mixin
            ? mixin.match(new RegExp(`${token}:\\s*(#[0-9a-f]{6})`, 'i'))
            : entry?.match(
                  new RegExp(`\\b${EDITOR_KEYS[token]}:\\s*(#[0-9a-f]{6})`, 'i')
              ))?.[1] ?? '';
    const style = {
        // The browser substitutes `var()` in a computed custom property, so
        // the shared mix arrives as two colours.
        getPropertyValue: (token: string) =>
            hex(token) ||
            (token === '--app-muted-on-tint-color'
                ? `color-mix( in srgb, ${hex('--app-heading-color')} ${MUTED_MIX}%, ${hex('--app-muted-color')} )`
                : ''),
    };
    const surfaces = readThemeAccentSurfaces(style);
    if (!surfaces) throw new Error(`No surfaces for ${id}`);
    return surfaces;
}

const mixHex = (base: string, top: string, amount: number) => {
    const channel = (hex: string, i: number) =>
        parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16);
    return (
        '#' +
        [0, 1, 2]
            .map((i) =>
                Math.round(
                    channel(base, i) +
                        (channel(top, i) - channel(base, i)) * amount
                )
                    .toString(16)
                    .padStart(2, '0')
            )
            .join('')
    );
};

describe('theme accent tokens', () => {
    it('reads every surface token of each preset palette', () => {
        for (const preset of THEME_PRESETS) {
            expect(presetSurfaces(preset.id).all).toHaveLength(
                THEME_ACCENT_SURFACE_TOKENS.length
            );
        }
    });

    describe.each(THEME_PRESETS.map((preset) => [preset.id, preset.mode]))(
        '%s preset',
        (id, mode) => {
            const surfaces = presetSurfaces(id);

            it.each(THEME_ACCENTS.map((accent) => [accent.id, accent.hex]))(
                'keeps %s readable as text and under text',
                (_accent, hex) => {
                    const tokens = deriveThemeAccentTokens(hex, surfaces);
                    const selection = tokens['--app-selection-color']!;
                    const text = tokens['--app-selection-text-color']!;
                    const on = tokens['--app-selection-on-color']!;
                    const softTint = mode === 'dark' ? 0.18 : 0.14;
                    const strongTint = mode === 'dark' ? 0.28 : 0.22;

                    // Both are text colours: the accent on surfaces and its
                    // plain tint (badges), the text role on the strongest.
                    for (const [color, tint] of [
                        [selection, softTint],
                        [text, strongTint],
                    ] as const) {
                        for (const surface of surfaces.all) {
                            expect(
                                contrastRatio(color, surface)
                            ).toBeGreaterThanOrEqual(4.5);
                            expect(
                                contrastRatio(
                                    color,
                                    mixHex(surface, selection, tint)
                                )
                            ).toBeGreaterThanOrEqual(4.5);
                        }
                    }
                    // A selected row's muted text (hints, addresses) on the
                    // plain tint, weakened where the accent needs it.
                    const surface = tokens['--app-selection-surface'];
                    const rowTint = surface
                        ? Number(/ (\d+)%/.exec(surface)?.[1]) / 100
                        : softTint;
                    expect(rowTint).toBeGreaterThan(0.08);
                    expect(rowTint).toBeLessThanOrEqual(softTint);
                    expect(surfaces.selectable).toHaveLength(4);
                    const muted = surfaces.mutedOnTint ?? '';
                    expect(muted).toMatch(/^#[0-9a-f]{6}$/);
                    for (const base of surfaces.selectable) {
                        expect(
                            contrastRatio(
                                muted,
                                mixHex(base, selection, rowTint)
                            )
                        ).toBeGreaterThanOrEqual(4.5);
                    }
                    // Text on accent fills: buttons, the empty-state CTA
                    // gradient toward the heading ink, Material primary.
                    expect(tokens['--mat-sys-on-primary']).toBe(on);
                    for (const fill of [
                        selection,
                        mixHex(selection, surfaces.heading, 0.2),
                        mixHex(selection, surfaces.heading, 0.4),
                        tokens['--mat-sys-primary']!,
                    ]) {
                        expect(contrastRatio(on, fill)).toBeGreaterThanOrEqual(
                            4.5
                        );
                    }
                    expect(
                        contrastRatio(
                            tokens['--mat-sys-on-primary-container']!,
                            tokens['--mat-sys-primary-container']!
                        )
                    ).toBeGreaterThanOrEqual(4.5);
                }
            );
        }
    );

    it('keeps the selected-row foreground of light presets', () => {
        const light = deriveThemeAccentTokens(
            '#3b82f6',
            presetSurfaces('light')
        );
        const dark = deriveThemeAccentTokens('#3b82f6', presetSurfaces('dark'));

        expect(light['--app-list-selected-fg']).toBeUndefined();
        expect(dark['--app-list-selected-fg']).toBe(
            dark['--app-selection-text-color']
        );
    });

    it('leaves an accent that already has the contrast unchanged', () => {
        // A pale amber is readable on the dark preset and on its own tint.
        const tokens = deriveThemeAccentTokens(
            '#ffe0a3',
            presetSurfaces('dark')
        );
        expect(tokens['--app-selection-color']).toBe('#ffe0a3');
    });

    it('returns null when the theme styles are not loaded', () => {
        expect(
            readThemeAccentSurfaces({ getPropertyValue: () => '' })
        ).toBeNull();
    });
});
