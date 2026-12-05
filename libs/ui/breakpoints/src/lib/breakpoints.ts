/**
 * Viewport breakpoints for `matchMedia`: the same named steps as
 * `libs/ui/styles/_breakpoints.scss`, which the stylesheets use. A step's
 * `below` query includes the step (`max-width: 640px`); its `above` query
 * starts one pixel later (`min-width: 641px`), so the pair never overlaps.
 * `breakpoints.spec.ts` fails when the two files disagree.
 */

/** Widths, narrowest first (px). */
export const VIEWPORT_WIDTHS = {
    'phone-sm': 480,
    phone: 640,
    compact: 720,
    tablet: 800,
    laptop: 960,
    desktop: 1100,
    favorites: 1200,
} as const;

/** Heights, shortest first (px). */
export const VIEWPORT_HEIGHTS = {
    short: 400,
    compact: 600,
} as const;

export type ViewportWidth = keyof typeof VIEWPORT_WIDTHS;
export type ViewportHeight = keyof typeof VIEWPORT_HEIGHTS;

export function widthBelow(name: ViewportWidth): string {
    return `(max-width: ${VIEWPORT_WIDTHS[name]}px)`;
}

export function widthAbove(name: ViewportWidth): string {
    return `(min-width: ${VIEWPORT_WIDTHS[name] + 1}px)`;
}

export function heightBelow(name: ViewportHeight): string {
    return `(max-height: ${VIEWPORT_HEIGHTS[name]}px)`;
}

export function heightAbove(name: ViewportHeight): string {
    return `(min-height: ${VIEWPORT_HEIGHTS[name] + 1}px)`;
}

/** The phone layout (see "Phone Layout" in the UI guidelines). */
export const PHONE_VIEWPORT_QUERY = widthBelow('phone');

/**
 * `window.matchMedia(query)`, or `null` where there is no `matchMedia`
 * (JSDOM, server code), so callers can fall back to their desktop default.
 */
export function viewportMediaQuery(query: string): MediaQueryList | null {
    return typeof window !== 'undefined' &&
        typeof window.matchMedia === 'function'
        ? window.matchMedia(query)
        : null;
}
