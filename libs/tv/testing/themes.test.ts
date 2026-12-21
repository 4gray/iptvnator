import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    applyTvTheme,
    normalizeTvTheme,
    tvThemeProperties,
    tvThemes,
    tvThemeTokens,
} from '@iptvnator/tv/util';

const luminance = (hex: string) => {
    const [r, g, b] = [1, 3, 5].map((at) => {
        const value = parseInt(hex.slice(at, at + 2), 16) / 255;
        return value <= 0.03928
            ? value / 12.92
            : ((value + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: string, b: string) => {
    const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (high + 0.05) / (low + 0.05);
};

test('every TV theme keeps text, the focus plate and the accent readable', () => {
    // Text on the surfaces it sits on, at 4.5:1; the focus plate and the
    // accent must stand clear of the page.
    const pairs: [string, string, number][] = [
        ['--tv-text', '--tv-bg', 7],
        ['--tv-text', '--tv-selected', 4.5],
        ['--tv-muted', '--tv-bg', 4.5],
        ['--tv-muted', '--tv-surface', 4.5],
        ['--tv-muted', '--tv-control-hover', 4.5],
        ['--tv-on-focus', '--tv-focus-bg', 7],
        ['--tv-on-focus-muted', '--tv-focus-bg', 4.5],
        ['--tv-on-accent', '--tv-accent', 4.5],
        ['--tv-accent', '--tv-bg', 4.5],
        ['--tv-focus-bg', '--tv-selected', 4.5],
    ];
    for (const { id, palette } of tvThemes) {
        if (!palette) continue;
        assert.deepEqual(Object.keys(palette), [...tvThemeTokens], id);
        for (const [front, back, least] of pairs) {
            const ratio = contrast(
                palette[front as keyof typeof palette],
                palette[back as keyof typeof palette]
            );
            assert.ok(
                ratio >= least,
                `${id}: ${front} on ${back} is ${ratio.toFixed(2)}`
            );
        }
    }
});

test('a TV theme sets its tokens and Graphite clears them', () => {
    const set = new Map<string, string>();
    const style = {
        setProperty: (name: string, value: string) => void set.set(name, value),
        removeProperty: (name: string) => (set.delete(name), ''),
    };
    applyTvTheme('nord', style);
    assert.equal(set.get('--tv-bg'), '#242933');
    assert.equal(set.get('--tv-bg-rgb'), '36, 41, 51');
    assert.equal(set.size, tvThemeTokens.length + 2);
    applyTvTheme('graphite', style);
    assert.equal(set.size, 0);
    assert.deepEqual(tvThemeProperties('graphite'), {});
});

test('an unknown saved theme falls back to Graphite', () => {
    assert.equal(normalizeTvTheme('dracula'), 'dracula');
    assert.equal(normalizeTvTheme('solar-flare'), 'graphite');
    assert.equal(normalizeTvTheme(undefined), 'graphite');
});
