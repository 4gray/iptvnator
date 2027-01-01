/** The system setting behind "Reduce motion". */
export const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

/**
 * Whether the system asks for less motion right now. False where there is no
 * `matchMedia` (JSDOM, server code).
 */
export function prefersReducedMotion(): boolean {
    return (
        typeof window !== 'undefined' &&
        typeof window.matchMedia === 'function' &&
        window.matchMedia(REDUCED_MOTION_QUERY).matches
    );
}

/**
 * The `behavior` of a scroll that should glide: `'smooth'`, or `'auto'` (a
 * jump) under reduced motion. Browsers do not apply the setting to scripted
 * scrolls themselves. Ask at every scroll; the setting can change while the
 * app runs. ESLint rejects a literal `'smooth'` elsewhere.
 */
export function smoothScrollBehavior(): ScrollBehavior {
    return prefersReducedMotion() ? 'auto' : 'smooth';
}
