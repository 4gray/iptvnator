import {
    computed,
    ElementRef,
    inject,
    Injectable,
    Signal,
} from '@angular/core';
import { LIVE_CATEGORIES_POPOVER } from './live-categories-popover.token';
import {
    injectLiveCompactViewport,
    LIVE_COMPACT_VIEWPORT_QUERY,
} from './live-compact-viewport';
import { PortalRailSection } from './navigation/portal-rail-links';

/**
 * Sections whose categories rail belongs to a live layout and folds with its
 * panels. The rail of any other section lists a catalog.
 */
export const LIVE_CATEGORY_SECTIONS: ReadonlySet<PortalRailSection> = new Set([
    'live',
    'itv',
    'radio',
]);

/**
 * A touch screen in the compact band: a tablet held upright, mostly. The
 * band is the one live TV folds its categories rail in; a mouse-driven
 * window of the same width keeps the rail beside the catalog.
 */
export const CATALOG_CATEGORIES_FOLD_QUERY = `${LIVE_COMPACT_VIEWPORT_QUERY} and (pointer: coarse)`;

/**
 * Whether the categories rail of a movie or series catalog is folded. Beside
 * a 300px rail an 820px tablet had room for two posters in a row, and a
 * title's details for about 460px. While folded, the catalog's title is a
 * dropdown that opens the same rail as a popover (`LIVE_CATEGORIES_POPOVER`),
 * and a title's details take the whole width.
 *
 * Derived from the viewport and never stored: turning the tablet brings the
 * rail back.
 */
@Injectable({ providedIn: 'root' })
export class CatalogCategoriesFoldService {
    readonly folded = injectLiveCompactViewport(
        undefined,
        CATALOG_CATEGORIES_FOLD_QUERY
    );
}

/**
 * The catalog's side of the fold: whether it offers the categories itself,
 * and the popover it opens. Not offered without the shell's popover (unit
 * tests, a host that renders no categories rail). Must run in an injection
 * context.
 */
export function injectCatalogCategoriesDropdown(): {
    shown: Signal<boolean>;
    open(origin: HTMLElement): void;
    /**
     * Opens the popover under the host's first element matching `selector`:
     * for a button another component renders, such as the action of the
     * "no category selected" view, which has no title to carry the dropdown.
     */
    openAt(selector: string): void;
} {
    const popover = inject(LIVE_CATEGORIES_POPOVER, { optional: true });
    const fold = inject(CatalogCategoriesFoldService);
    const host = inject<ElementRef<HTMLElement>>(ElementRef, {
        optional: true,
    });
    return {
        shown: computed(() => popover !== null && fold.folded()),
        open: (origin) => popover?.open(origin),
        openAt: (selector) => {
            const origin =
                host?.nativeElement.querySelector<HTMLElement>(selector);
            if (origin) {
                popover?.open(origin);
            }
        },
    };
}
