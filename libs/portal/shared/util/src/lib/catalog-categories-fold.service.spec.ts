import { ElementRef, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
    CATALOG_CATEGORIES_FOLD_QUERY,
    CATALOG_CATEGORIES_FOLDABLE_QUERY,
    CATALOG_CATEGORIES_RAIL_STORAGE_KEY,
    CatalogCategoriesFoldService,
    injectCatalogCategoriesDropdown,
} from './catalog-categories-fold.service';
import { LIVE_CATEGORIES_POPOVER } from './live-categories-popover.token';
import { LIVE_COMPACT_VIEWPORT_QUERY } from './live-compact-viewport';
import { REMOTE_LAYER_CLASS } from './remote-layer';

/**
 * A `matchMedia` for the queries of the fold: `wide` (past the phone
 * layout), `touch` (a tablet) and `compact` (the small desktop window
 * band), each of which can be flipped.
 */
function stubMatchMedia(initial: {
    wide: boolean;
    touch: boolean;
    compact?: boolean;
}) {
    const state = { compact: false, ...initial };
    const listeners = new Map<
        string,
        Set<(event: MediaQueryListEvent) => void>
    >();
    const matches = (query: string) =>
        query === CATALOG_CATEGORIES_FOLD_QUERY
            ? state.wide && state.touch
            : query === LIVE_COMPACT_VIEWPORT_QUERY
              ? state.wide && state.compact
              : query === CATALOG_CATEGORIES_FOLDABLE_QUERY && state.wide;
    const original = window.matchMedia;
    window.matchMedia = ((query: string) => ({
        matches: matches(query),
        media: query,
        addEventListener: (
            _: string,
            listener: (event: MediaQueryListEvent) => void
        ) => {
            if (!listeners.has(query)) {
                listeners.set(query, new Set());
            }
            listeners.get(query)?.add(listener);
        },
        removeEventListener: (
            _: string,
            listener: (event: MediaQueryListEvent) => void
        ) => listeners.get(query)?.delete(listener),
    })) as unknown as typeof window.matchMedia;
    return {
        set(next: Partial<typeof state>) {
            Object.assign(state, next);
            listeners.forEach((set, query) =>
                set.forEach((listener) =>
                    listener({ matches: matches(query) } as MediaQueryListEvent)
                )
            );
        },
        restore() {
            window.matchMedia = original;
        },
    };
}

const TABLET = { wide: true, touch: true };
const DESKTOP = { wide: true, touch: false };

describe('CatalogCategoriesFoldService', () => {
    let media: ReturnType<typeof stubMatchMedia>;

    beforeEach(() => localStorage.clear());
    afterEach(() => {
        media.restore();
        localStorage.clear();
    });

    it('starts folded on a touch tablet and open with a mouse', () => {
        media = stubMatchMedia(TABLET);
        const fold = TestBed.inject(CatalogCategoriesFoldService);
        expect(CATALOG_CATEGORIES_FOLD_QUERY).toContain('(pointer: coarse)');
        expect(fold.folded()).toBe(true);

        media.set({ touch: false });
        expect(fold.folded()).toBe(false);
        expect(
            localStorage.getItem(CATALOG_CATEGORIES_RAIL_STORAGE_KEY)
        ).toBeNull();
    });

    it('keeps the choice over the default, across a restart', () => {
        media = stubMatchMedia(DESKTOP);
        const fold = TestBed.inject(CatalogCategoriesFoldService);
        fold.hide();
        expect(fold.folded()).toBe(true);
        expect(localStorage.getItem(CATALOG_CATEGORIES_RAIL_STORAGE_KEY)).toBe(
            'hidden'
        );

        TestBed.resetTestingModule();
        media.set(TABLET);
        const restarted = TestBed.inject(CatalogCategoriesFoldService);
        expect(restarted.folded()).toBe(true);
        restarted.show();
        expect(restarted.folded()).toBe(false);
        restarted.toggle();
        expect(restarted.folded()).toBe(true);
    });

    it('never folds the phone drawer', () => {
        localStorage.setItem(CATALOG_CATEGORIES_RAIL_STORAGE_KEY, 'hidden');
        media = stubMatchMedia({ wide: false, touch: true });
        const fold = TestBed.inject(CatalogCategoriesFoldService);
        expect(fold.folded()).toBe(false);

        localStorage.setItem(CATALOG_CATEGORIES_RAIL_STORAGE_KEY, 'shown');
        fold.toggle();
        expect(localStorage.getItem(CATALOG_CATEGORIES_RAIL_STORAGE_KEY)).toBe(
            'shown'
        );
    });

    it('folds in the compact window band without storing it', () => {
        localStorage.setItem(CATALOG_CATEGORIES_RAIL_STORAGE_KEY, 'shown');
        media = stubMatchMedia({ ...DESKTOP, compact: true });
        const fold = TestBed.inject(CatalogCategoriesFoldService);
        expect(fold.folded()).toBe(true);

        // Asked for inside the band: shown, hidden again, nothing stored.
        fold.show();
        expect(fold.folded()).toBe(false);
        fold.toggle();
        expect(fold.folded()).toBe(true);
        fold.toggle();
        expect(fold.folded()).toBe(false);
        expect(localStorage.getItem(CATALOG_CATEGORIES_RAIL_STORAGE_KEY)).toBe(
            'shown'
        );

        // A wide window goes by the stored choice; coming back folds again.
        media.set({ compact: false });
        expect(fold.folded()).toBe(false);
        fold.hide();
        media.set({ compact: true });
        expect(fold.folded()).toBe(true);
        fold.show();
        media.set({ compact: false });
        expect(fold.folded()).toBe(true);
        expect(localStorage.getItem(CATALOG_CATEGORIES_RAIL_STORAGE_KEY)).toBe(
            'hidden'
        );
    });

    it('leaves a remote-driven TV in the band to its stored choice', async () => {
        const root = document.documentElement;
        root.classList.add(REMOTE_LAYER_CLASS);
        try {
            media = stubMatchMedia({ ...DESKTOP, compact: true });
            const fold = TestBed.inject(CatalogCategoriesFoldService);
            expect(fold.folded()).toBe(false);
            fold.hide();
            expect(
                localStorage.getItem(CATALOG_CATEGORIES_RAIL_STORAGE_KEY)
            ).toBe('hidden');
            fold.show();

            // The couch mode switches off: the window is a small one again.
            root.classList.remove(REMOTE_LAYER_CLASS);
            await new Promise((resolve) => setTimeout(resolve));
            expect(fold.folded()).toBe(true);
        } finally {
            root.classList.remove(REMOTE_LAYER_CLASS);
        }
    });

    it('leaves a touch tablet in the band to its stored choice', () => {
        media = stubMatchMedia({ ...TABLET, compact: true });
        const fold = TestBed.inject(CatalogCategoriesFoldService);
        expect(fold.folded()).toBe(true);
        fold.show();
        expect(fold.folded()).toBe(false);
        expect(localStorage.getItem(CATALOG_CATEGORIES_RAIL_STORAGE_KEY)).toBe(
            'shown'
        );
    });

    it('ignores a stored value it does not know', () => {
        localStorage.setItem(CATALOG_CATEGORIES_RAIL_STORAGE_KEY, 'collapsed');
        media = stubMatchMedia(DESKTOP);
        expect(TestBed.inject(CatalogCategoriesFoldService).folded()).toBe(
            false
        );
    });

    it('offers the dropdown only with the shell popover', () => {
        media = stubMatchMedia(TABLET);
        const without = TestBed.runInInjectionContext(() =>
            injectCatalogCategoriesDropdown()
        );
        expect(without.shown()).toBe(false);

        TestBed.resetTestingModule();
        const open = vi.fn();
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: LIVE_CATEGORIES_POPOVER,
                    useValue: {
                        open,
                        close: vi.fn(),
                        showCategoriesPanel: vi.fn(),
                    },
                },
            ],
        });
        const dropdown = TestBed.runInInjectionContext(() =>
            injectCatalogCategoriesDropdown()
        );
        expect(dropdown.shown()).toBe(true);
        const origin = document.createElement('button');
        dropdown.open(origin);
        expect(open).toHaveBeenCalledWith(origin);
    });

    it('opens under an element the host renders', () => {
        media = stubMatchMedia(TABLET);
        const open = vi.fn();
        const host = document.createElement('div');
        const action = host.appendChild(document.createElement('button'));
        action.dataset['standbyAction'] = 'action';
        TestBed.configureTestingModule({
            providers: [
                { provide: ElementRef, useValue: new ElementRef(host) },
                {
                    provide: LIVE_CATEGORIES_POPOVER,
                    useValue: {
                        open,
                        close: vi.fn(),
                        showCategoriesPanel: vi.fn(),
                    },
                },
            ],
        });
        const dropdown = TestBed.runInInjectionContext(() =>
            injectCatalogCategoriesDropdown()
        );

        dropdown.openAt('[data-standby-action=missing]');
        expect(open).not.toHaveBeenCalled();
        dropdown.openAt('[data-standby-action=action]');
        expect(open).toHaveBeenCalledWith(action);
    });

    it('folds with Cmd/Ctrl+B and hands focus to the title dropdown', () => {
        vi.useFakeTimers();
        media = stubMatchMedia(DESKTOP);
        const host = document.body.appendChild(document.createElement('div'));
        const dropdownButton = host.appendChild(
            document.createElement('button')
        );
        dropdownButton.dataset['testId'] = 'catalog-category-dropdown';
        TestBed.configureTestingModule({
            providers: [
                { provide: ElementRef, useValue: new ElementRef(host) },
                {
                    provide: LIVE_CATEGORIES_POPOVER,
                    useValue: {
                        open: vi.fn(),
                        close: vi.fn(),
                        showCategoriesPanel: vi.fn(),
                    },
                },
            ],
        });
        const showsDetails = signal(false);
        const dropdown = TestBed.runInInjectionContext(() =>
            injectCatalogCategoriesDropdown(() => !showsDetails())
        );
        TestBed.tick();
        expect(dropdown.shown()).toBe(false);
        // The rail may offer its hide button only while this view is up
        // and shows its list: a title's details carry no dropdown.
        const fold = TestBed.inject(CatalogCategoriesFoldService);
        expect(fold.hasDropdownHost()).toBe(true);
        showsDetails.set(true);
        expect(fold.hasDropdownHost()).toBe(false);
        showsDetails.set(false);
        expect(fold.hasDropdownHost()).toBe(true);

        document.dispatchEvent(
            new KeyboardEvent('keydown', { key: 'b', ctrlKey: true })
        );
        expect(dropdown.shown()).toBe(true);
        TestBed.tick();
        vi.runAllTimers();
        expect(document.activeElement).toBe(dropdownButton);

        document.dispatchEvent(
            new KeyboardEvent('keydown', { key: 'b', metaKey: true })
        );
        expect(dropdown.shown()).toBe(false);

        // Without a title ("no category selected") the view's action is
        // the way back, and takes the focus instead.
        TestBed.tick();
        dropdownButton.remove();
        const action = host.appendChild(document.createElement('button'));
        action.dataset['standbyAction'] = 'action';
        document.dispatchEvent(
            new KeyboardEvent('keydown', { key: 'b', ctrlKey: true })
        );
        TestBed.tick();
        vi.runAllTimers();
        expect(document.activeElement).toBe(action);
        document.dispatchEvent(
            new KeyboardEvent('keydown', { key: 'b', ctrlKey: true })
        );

        TestBed.resetTestingModule();
        expect(fold.hasDropdownHost()).toBe(false);
        document.dispatchEvent(
            new KeyboardEvent('keydown', { key: 'b', ctrlKey: true })
        );
        expect(localStorage.getItem(CATALOG_CATEGORIES_RAIL_STORAGE_KEY)).toBe(
            'shown'
        );
        host.remove();
        vi.useRealTimers();
    });
});
