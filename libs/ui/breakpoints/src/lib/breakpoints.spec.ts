// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
    heightAbove,
    heightBelow,
    PHONE_VIEWPORT_QUERY,
    VIEWPORT_HEIGHTS,
    VIEWPORT_WIDTHS,
    viewportMediaQuery,
    widthAbove,
    widthBelow,
} from './breakpoints';

/** `$name: ( key: 640px, … )` from the Sass partial, comments dropped. */
function sassMap(source: string, name: string): Record<string, number> {
    const body = source
        .replace(/\/\/[^\n]*/g, '')
        .match(new RegExp(`\\$${name}:\\s*\\(([^)]*)\\);`))?.[1];
    if (!body) throw new Error(`$${name} not found in _breakpoints.scss`);
    const entries = body.matchAll(/([a-z][\w-]*):\s*(\d+)px/g);
    return Object.fromEntries(
        [...entries].map(([, key, px]) => [key, Number(px)])
    );
}

describe('viewport breakpoints', () => {
    const scss = readFileSync(
        resolve(process.cwd(), 'libs/ui/styles/_breakpoints.scss'),
        'utf8'
    );

    // `@media` cannot read the TS constants, so the stylesheets keep their
    // own copy; a step changed in one file only would split the layout.
    it('match the Sass map step for step', () => {
        expect(sassMap(scss, 'widths')).toEqual(VIEWPORT_WIDTHS);
        expect(sassMap(scss, 'heights')).toEqual(VIEWPORT_HEIGHTS);
    });

    it('build below queries that include the step and above queries that start after it', () => {
        expect(widthBelow('phone')).toBe('(max-width: 640px)');
        expect(widthAbove('phone')).toBe('(min-width: 641px)');
        expect(heightBelow('compact')).toBe('(max-height: 600px)');
        expect(heightAbove('compact')).toBe('(min-height: 601px)');
        expect(PHONE_VIEWPORT_QUERY).toBe('(max-width: 640px)');
    });

    it('list each scale in ascending order', () => {
        for (const scale of [VIEWPORT_WIDTHS, VIEWPORT_HEIGHTS]) {
            const values = Object.values(scale);
            expect(values).toEqual([...values].sort((a, b) => a - b));
        }
    });

    it('returns null without matchMedia and the query list with it', () => {
        const original = window.matchMedia;
        try {
            Object.defineProperty(window, 'matchMedia', {
                configurable: true,
                value: undefined,
            });
            expect(viewportMediaQuery(PHONE_VIEWPORT_QUERY)).toBeNull();

            const list = { matches: true } as MediaQueryList;
            const matchMedia = vi.fn(() => list);
            Object.defineProperty(window, 'matchMedia', {
                configurable: true,
                value: matchMedia,
            });
            expect(viewportMediaQuery(PHONE_VIEWPORT_QUERY)).toBe(list);
            expect(matchMedia).toHaveBeenCalledWith('(max-width: 640px)');
        } finally {
            Object.defineProperty(window, 'matchMedia', {
                configurable: true,
                value: original,
            });
        }
    });
});
