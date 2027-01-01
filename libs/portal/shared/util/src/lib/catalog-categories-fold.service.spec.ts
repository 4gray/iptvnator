import { ElementRef } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
    CATALOG_CATEGORIES_FOLD_QUERY,
    CatalogCategoriesFoldService,
    injectCatalogCategoriesDropdown,
} from './catalog-categories-fold.service';
import { LIVE_CATEGORIES_POPOVER } from './live-categories-popover.token';

/** A `matchMedia` that matches only the fold's query, and can be flipped. */
function stubMatchMedia(matches: boolean) {
    const listeners = new Set<(event: MediaQueryListEvent) => void>();
    const original = window.matchMedia;
    window.matchMedia = ((query: string) => ({
        matches: query === CATALOG_CATEGORIES_FOLD_QUERY && matches,
        media: query,
        addEventListener: (
            _: string,
            listener: (event: MediaQueryListEvent) => void
        ) => {
            if (query === CATALOG_CATEGORIES_FOLD_QUERY) {
                listeners.add(listener);
            }
        },
        removeEventListener: (
            _: string,
            listener: (event: MediaQueryListEvent) => void
        ) => listeners.delete(listener),
    })) as unknown as typeof window.matchMedia;
    return {
        set(next: boolean) {
            listeners.forEach((listener) =>
                listener({ matches: next } as MediaQueryListEvent)
            );
        },
        restore() {
            window.matchMedia = original;
        },
    };
}

describe('CatalogCategoriesFoldService', () => {
    let media: ReturnType<typeof stubMatchMedia>;

    afterEach(() => media.restore());

    it('asks for a touch screen inside the compact band', () => {
        media = stubMatchMedia(false);
        expect(CATALOG_CATEGORIES_FOLD_QUERY).toContain('(pointer: coarse)');
        expect(CATALOG_CATEGORIES_FOLD_QUERY).toContain('min-width');
        expect(CATALOG_CATEGORIES_FOLD_QUERY).toContain('max-width');
    });

    it('follows the viewport and stores nothing', () => {
        media = stubMatchMedia(true);
        const fold = TestBed.inject(CatalogCategoriesFoldService);
        expect(fold.folded()).toBe(true);

        media.set(false);
        expect(fold.folded()).toBe(false);
    });

    it('offers the dropdown only with the shell popover', () => {
        media = stubMatchMedia(true);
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
        media = stubMatchMedia(true);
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
});
