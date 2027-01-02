import {
    computed,
    DestroyRef,
    effect,
    ElementRef,
    inject,
    Injectable,
    Signal,
    signal,
} from '@angular/core';
import { widthAbove } from '@iptvnator/ui/breakpoints';
import { LIVE_CATEGORIES_POPOVER } from './live-categories-popover.token';
import { focusIfFocusLost } from './focus-handoff';
import { isLiveSidebarShortcut } from './keyboard';
import { injectLiveCompactViewport } from './live-compact-viewport';
import { PortalRailSection } from './navigation/portal-rail-links';
import { injectRemoteLayer } from './remote-layer';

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
 * Where a catalog's categories rail can fold at all: wider than the phone
 * layout, whose rail is the off-canvas drawer and ignores the fold.
 */
export const CATALOG_CATEGORIES_FOLDABLE_QUERY = widthAbove('phone');

/**
 * A touch screen wider than a phone: a tablet in either position. There the
 * rail starts folded; a mouse-driven window starts with it open.
 */
export const CATALOG_CATEGORIES_FOLD_QUERY = `${CATALOG_CATEGORIES_FOLDABLE_QUERY} and (pointer: coarse)`;

export const CATALOG_CATEGORIES_RAIL_STORAGE_KEY = 'catalog-categories-rail';

type CatalogRailChoice = 'shown' | 'hidden';

function restoreChoice(): CatalogRailChoice | null {
    try {
        const stored = localStorage.getItem(
            CATALOG_CATEGORIES_RAIL_STORAGE_KEY
        );
        return stored === 'shown' || stored === 'hidden' ? stored : null;
    } catch {
        return null;
    }
}

/**
 * Whether the categories rail of a movie or series catalog is folded. Beside
 * a 300px rail an 820px tablet had room for two posters in a row, and a
 * title's details for about 460px. While folded, the catalog's title is a
 * dropdown that opens the same rail as a popover (`LIVE_CATEGORIES_POPOVER`),
 * and a title's details take the whole width.
 *
 * The user's choice (the rail header's hide button, the popover's "show
 * categories panel", `Cmd/Ctrl+B`) is stored, apart from the live TV panels:
 * a folded live rail still leaves the channel list, a folded catalog rail
 * leaves nothing beside the posters. Until a choice exists the rail starts
 * folded on a touch tablet and open elsewhere.
 *
 * In a mouse-driven window of the compact desktop band
 * (`LIVE_COMPACT_VIEWPORT_QUERY`) the rail is folded whatever is stored, as
 * the live rail is: at the 900px window minimum it left the posters two in
 * a row and a title's player 511px.
 * That fold is derived, never stored, so a wider window brings the stored
 * choice back. Asking for the rail there shows it until it is hidden again
 * or the viewport leaves and re-enters the band; neither touches the
 * stored choice.
 */
@Injectable({ providedIn: 'root' })
export class CatalogCategoriesFoldService {
    private readonly choice = signal<CatalogRailChoice | null>(restoreChoice());
    private readonly foldable = injectLiveCompactViewport(
        undefined,
        CATALOG_CATEGORIES_FOLDABLE_QUERY
    );
    private readonly touchTablet = injectLiveCompactViewport(
        undefined,
        CATALOG_CATEGORIES_FOLD_QUERY
    );

    /** The user unfolded the rail inside the compact band. */
    private readonly compactRailRequested = signal(false);
    // Entering the band folds the rail again, whatever was asked for during
    // an earlier visit.
    private readonly compactViewport = injectLiveCompactViewport((compact) => {
        if (compact) {
            this.compactRailRequested.set(false);
        }
    });

    private readonly remoteLayer = injectRemoteLayer();

    /**
     * A mouse-driven window in the compact band. A touch tablet there goes
     * by its stored choice: it already starts folded, and a pinned rail
     * must last across a restart. So does a TV, whose large interface size
     * is a 960px viewport: the remote walks the rail and the posters as two
     * columns.
     */
    private readonly compactWindow = computed(
        () =>
            this.compactViewport() &&
            !this.touchTablet() &&
            !this.remoteLayer()
    );

    readonly folded = computed(() => {
        if (!this.foldable()) {
            return false;
        }
        if (this.compactWindow()) {
            return !this.compactRailRequested();
        }
        const choice = this.choice();
        return choice === null ? this.touchTablet() : choice === 'hidden';
    });

    /**
     * A view that shows its title as the category dropdown is on screen,
     * so a folded rail has a way back through it. A title's details have
     * none, on their own page (Xtream) or inside the catalog view
     * (Stalker): the shell's restore handle is the way back there.
     */
    readonly hasDropdownHost = computed(() =>
        this.dropdownHosts().some((offersDropdown) => offersDropdown())
    );
    private readonly dropdownHosts = signal<readonly (() => boolean)[]>([]);

    /**
     * The shell renders a restore handle over any view that has no dropdown
     * of its own. Without one (a host that is not the workspace shell) the
     * rail may be hidden only while a dropdown is on screen.
     */
    readonly canBeHidden = computed(
        () => this.hasDropdownHost() || this.restoreHandles() > 0
    );
    private readonly restoreHandles = signal(0);

    /** Returns the release for the handle's destruction. */
    registerRestoreHandle(): () => void {
        this.restoreHandles.update((count) => count + 1);
        return () => this.restoreHandles.update((count) => count - 1);
    }

    /**
     * `offersDropdown` is read reactively: false while the host shows
     * something without the title. Returns the release for the host's
     * destruction.
     */
    registerDropdownHost(
        offersDropdown: () => boolean = () => true
    ): () => void {
        this.dropdownHosts.update((hosts) => [...hosts, offersDropdown]);
        return () =>
            this.dropdownHosts.update((hosts) =>
                hosts.filter((host) => host !== offersDropdown)
            );
    }

    hide(): void {
        this.choose('hidden');
    }

    show(): void {
        this.choose('shown');
    }

    /** Nothing to toggle where the rail is the phone drawer. */
    toggle(): void {
        if (!this.foldable()) {
            return;
        }
        this.choose(this.folded() ? 'shown' : 'hidden');
    }

    private choose(choice: CatalogRailChoice): void {
        if (this.compactWindow()) {
            this.compactRailRequested.set(choice === 'shown');
            return;
        }
        this.choice.set(choice);
        try {
            localStorage.setItem(CATALOG_CATEGORIES_RAIL_STORAGE_KEY, choice);
        } catch {
            // Storage unavailable: the choice lasts for the session.
        }
    }
}

/**
 * The catalog's side of the fold: whether it offers the categories itself,
 * and the popover it opens. Not offered without the shell's popover (unit
 * tests, a host that renders no categories rail). Must run in an injection
 * context.
 */
export function injectCatalogCategoriesDropdown(
    /** False while the host shows a title's details instead of its list. */
    offersDropdown: () => boolean = () => true
): {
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
    const shown = computed(() => popover !== null && fold.folded());
    const hostElement = host?.nativeElement;
    if (popover !== null && hostElement) {
        // `Cmd/Ctrl+B` folds and unfolds the rail, as it does the live
        // panels. Document-level: the shortcut works from the rail too.
        const doc = hostElement.ownerDocument;
        const onKeydown = (event: KeyboardEvent) => {
            if (
                isLiveSidebarShortcut(event, hostElement) &&
                !event.defaultPrevented
            ) {
                event.preventDefault();
                fold.toggle();
            }
        };
        doc.addEventListener('keydown', onKeydown);
        const releaseHost = fold.registerDropdownHost(offersDropdown);
        inject(DestroyRef).onDestroy(() => {
            doc.removeEventListener('keydown', onKeydown);
            releaseHost();
        });
        // Folding removes the rail's hide button from under the focus: the
        // way back takes it once rendered.
        let wasShown: boolean | null = null;
        effect(() => {
            const now = shown();
            const folded = wasShown === false && now;
            wasShown = now;
            if (folded) {
                // The "no category selected" view has no title: its
                // "Choose category" action is the way back there.
                setTimeout(() =>
                    focusIfFocusLost(
                        hostElement.querySelector<HTMLElement>(
                            '[data-test-id="catalog-category-dropdown"], [data-standby-action=action]'
                        )
                    )
                );
            }
        });
    }
    return {
        shown,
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
