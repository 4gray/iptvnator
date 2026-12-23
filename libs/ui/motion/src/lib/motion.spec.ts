// @vitest-environment jsdom
import { prefersReducedMotion, smoothScrollBehavior } from './motion';

describe('reduced motion', () => {
    const original = window.matchMedia;
    let reduced: boolean;

    beforeEach(() => {
        reduced = false;
        window.matchMedia = ((query: string) => ({
            matches: query === '(prefers-reduced-motion: reduce)' && reduced,
        })) as typeof window.matchMedia;
    });

    afterEach(() => {
        window.matchMedia = original;
    });

    it('glides unless the system asks for less motion', () => {
        expect(prefersReducedMotion()).toBe(false);
        expect(smoothScrollBehavior()).toBe('smooth');
    });

    it('jumps under reduced motion, also when it is turned on later', () => {
        expect(smoothScrollBehavior()).toBe('smooth');
        reduced = true;
        expect(prefersReducedMotion()).toBe(true);
        expect(smoothScrollBehavior()).toBe('auto');
    });

    it('treats a missing matchMedia as no preference', () => {
        (window as { matchMedia?: unknown }).matchMedia = undefined;
        expect(prefersReducedMotion()).toBe(false);
        expect(smoothScrollBehavior()).toBe('smooth');
    });
});
