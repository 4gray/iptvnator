import { isLegacyRailChevronBlur } from '@iptvnator/ui/components';
import { LiveChannelCardComponent } from '@iptvnator/portal/shared/ui';
import type { XtreamFavoriteCatalogStatus } from '@iptvnator/shared/interfaces';
import {
    AfterViewInit,
    ChangeDetectionStrategy,
    Component,
    computed,
    ElementRef,
    OnDestroy,
    effect,
    inject,
    input,
    output,
    signal,
    untracked,
    viewChild,
    viewChildren,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatDividerModule } from '@angular/material/divider';
import { MatIcon } from '@angular/material/icon';
import { MatMenuModule, MatMenuTrigger } from '@angular/material/menu';
import { RouterLink } from '@angular/router';
import { TranslatePipe } from '@ngx-translate/core';
import { SettingsStore } from '@iptvnator/services';
import { applyChannelNameStrip } from '@iptvnator/shared/m3u-utils';
import { smoothScrollBehavior } from '@iptvnator/ui/motion';
import type { DashboardRemainingLabel } from './dashboard-playback.utils';

export interface DashboardRailAction {
    id: string;
    labelKey: string;
    /** Interpolation params for `labelKey`, e.g. a source name. */
    labelParams?: Record<string, string>;
    icon: string;
    destructive?: boolean;
    disabled?: boolean;
    separatorBefore?: boolean;
}

export interface DashboardRailCard {
    id: string;
    title: string;
    subtitle?: string;
    catalogStatus?: XtreamFavoriteCatalogStatus;
    imageUrl?: string;
    /** Live channel: a frame captured while it was watched. */
    frameUrl?: string;
    icon: string;
    contentType?: 'live' | 'movie' | 'series';
    link: string[];
    queryParams?: Record<string, string>;
    state?: Record<string, unknown>;
    actions?: DashboardRailAction[];
    epgLookupKey?: string;
    /**
     * Playlist the live card belongs to. An XMLTV key is only unique inside
     * the guide its playlist declares, so the dashboard's EPG lookup is
     * grouped and namespaced by that playlist's source scope.
     */
    epgPlaylistId?: string;
    /**
     * Key of the portal (Xtream/Stalker) EPG answer for a live card, asked
     * for lazily once the card is on screen — see
     * `DashboardPortalLiveEpgPresenter`. Unset for M3U cards.
     */
    liveEpgSourceKey?: string | null;
    /**
     * `'pending'` while the card's first portal answer is on its way: the
     * 'channel' layout shows a placeholder instead of the subtitle. A later
     * refresh keeps the previous answer on screen, so it never flashes.
     */
    nowPlayingState?: 'pending' | null;

    /**
     * Optional EPG enrichment shown by the 'channel' rail layout. Populated
     * asynchronously after the card list is computed — when null/undefined
     * the channel card renders without the program subtitle/progress.
     */
    nowPlayingTitle?: string | null;
    /** Localised time range like "12:15 – 13:40". */
    nowPlayingTimeRange?: string | null;
    /** 0–100, % through the current program. */
    nowPlayingProgress?: number | null;

    /**
     * 0–100 watched, attached for movies/series with a resume position so
     * the cover layout can render a thin "watched up to here" bar at the
     * bottom of the poster. Live cards and content without a tracked
     * position leave this unset.
     */
    watchProgress?: number | null;

    /**
     * Localised "S{n} · E{n}" badge for series with a tracked episode
     * position. Renders as a small chip next to the card subtitle so the
     * user can see which episode they were on without opening the show.
     */
    episodeBadge?: string | null;

    /**
     * Localised "12 min left" for Continue Watching cards with a known
     * duration. Sits beside the episode chip in the meta row; absent when
     * the position carries no duration.
     */
    remainingLabel?: DashboardRemainingLabel | null;

    /**
     * Subscription-expiry warning for portal source cards: a quiet amber
     * chip when the account expires soon, an error-toned one once it has.
     * The chip is passive — account details stay behind ⋮ → Account info.
     */
    expiryBadge?: { kind: 'expiring' | 'expired'; label: string } | null;
}

/**
 * Visual layout of the rail's cards.
 *  - 'cover': portrait poster (Netflix-style), used for movies/series and
 *    recently-added catalog items.
 *  - 'channel': compact horizontal info row (logo + channel name + current
 *    program + progress), used for live TV. TV station logos are small, so
 *    inflating them into 2:3 posters wastes space the cards never use.
 */
export type DashboardRailLayout = 'cover' | 'channel';

export interface DashboardRailActionSelection {
    action: DashboardRailAction;
    card: DashboardRailCard;
}

export interface DashboardRailImageFailure {
    id: string;
    imageUrl: string;
}

@Component({
    selector: 'lib-dashboard-rail',
    imports: [
        LiveChannelCardComponent,
        MatButtonModule,
        MatDividerModule,
        MatIcon,
        MatMenuModule,
        RouterLink,
        TranslatePipe,
    ],
    templateUrl: './dashboard-rail.component.html',
    styleUrl: './dashboard-rail.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DashboardRailComponent implements AfterViewInit, OnDestroy {
    /** Rail chevron kill switch, read once per rail. */
    readonly legacyChevronBlur = isLegacyRailChevronBlur();
    private readonly settingsStore = inject(SettingsStore);

    readonly label = input.required<string>();
    readonly items = input.required<DashboardRailCard[]>();
    readonly seeAllLink = input<string[] | null>(null);
    readonly seeAllState = input<Record<string, unknown> | null>(null);
    readonly aspectRatio = input<string>('2 / 3');
    readonly layout = input<DashboardRailLayout>('cover');
    readonly testId = input<string | null>(null);
    readonly actionSelected = output<DashboardRailActionSelection>();
    readonly imageFailed = output<DashboardRailImageFailure>();
    readonly manageImageFailures = input(true);
    /**
     * The cards inside (or just beyond) the rail's
     * viewport, in item order; emitted whenever that set changes. Lets the
     * host ask for per-card data — portal EPG — only for cards the user can
     * see. Environments without `IntersectionObserver` report every card.
     */
    readonly visibleCardsChanged = output<DashboardRailCard[]>();
    /** Exclude cards whose rail sits outside the scrollable workspace view. */
    readonly observeCardsInViewport = input(false);
    /**
     * True total in the underlying dataset. Shown as a count badge next to
     * the rail label. Falls back to `items().length` when not supplied.
     */
    readonly totalCount = input<number | null>(null);
    /**
     * Keeps the meta line under every cover card even when it is empty. A
     * rail that replaces a loading skeleton sets it: the skeleton always
     * draws that line, and a rail of cards without labels (movies with no
     * known duration) would otherwise come in shorter.
     */
    readonly reserveMetaLine = input(false);

    private readonly viewport =
        viewChild.required<ElementRef<HTMLDivElement>>('viewport');
    private readonly track =
        viewChild.required<ElementRef<HTMLDivElement>>('track');
    private readonly cardElements =
        viewChildren<ElementRef<HTMLElement>>('cardEl');

    private readonly contextMenuTrigger =
        viewChild.required<MatMenuTrigger>('contextMenuTrigger');
    private readonly contextMenuAnchor =
        viewChild.required<ElementRef<HTMLElement>>('contextMenuAnchor');
    /** Where focus was when the right-click menu opened; it returns there. */
    private contextMenuFocusOrigin: HTMLElement | null = null;

    readonly canScrollLeft = signal(false);
    readonly canScrollRight = signal(false);
    readonly failedImages = signal<Record<string, string>>({});
    private readonly viewReady = signal(false);

    private resizeObserver?: ResizeObserver;
    private intersectionObserver?: IntersectionObserver;
    private readonly visibleCardIds = new Set<string>();
    private lastVisibleSignature: string | null = null;
    private resetFrameId: number | null = null;
    /** Last mouse, pen or touch press inside the track. */
    private pointerPress: { timeStamp: number; touch: boolean } | null = null;
    private settleFrameId: number | null = null;

    /**
     * Which cards the rail shows, in order. Hosts rebuild their card objects
     * on every clock tick (live progress, expiry badges); only a change of
     * this identity is a new rail worth scrolling back to the start for or
     * re-observing.
     */
    private readonly cardIds = computed(() =>
        JSON.stringify(this.items().map((card) => card.id))
    );

    constructor() {
        effect(() => {
            this.cardIds();
            if (!this.viewReady()) return;
            this.scheduleResetToStart();
        });
        // The rendered card set changed: watch the new elements. Reading the
        // ids too keeps an id-only change (same elements, new cards) from
        // leaving a stale visible set behind.
        effect(() => {
            const elements = this.cardElements();
            this.cardIds();
            untracked(() => this.observeCards(elements));
        });
    }

    ngAfterViewInit(): void {
        this.viewReady.set(true);
        this.updateScrollState();
        this.resizeObserver = new ResizeObserver(() =>
            this.updateScrollState()
        );
        this.resizeObserver.observe(this.track().nativeElement);
    }

    ngOnDestroy(): void {
        this.resizeObserver?.disconnect();
        this.intersectionObserver?.disconnect();
        this.intersectionObserver = undefined;
        this.cancelPendingReset();
        if (this.observeCardsInViewport() && this.visibleCardIds.size) {
            this.visibleCardsChanged.emit([]);
        }
    }

    private observeCards(elements: readonly ElementRef<HTMLElement>[]): void {
        const renderedIds = new Set(
            elements.map((element) => element.nativeElement.dataset['cardId'])
        );
        for (const id of [...this.visibleCardIds]) {
            if (!renderedIds.has(id)) this.visibleCardIds.delete(id);
        }

        if (typeof IntersectionObserver === 'undefined') {
            for (const id of renderedIds) {
                if (id) this.visibleCardIds.add(id);
            }
            this.emitVisibleCards();
            return;
        }

        this.intersectionObserver?.disconnect();
        // Cards that left the list are reported gone at once; the observer's
        // initial notifications then settle the cards that are still here.
        this.emitVisibleCards();
        if (elements.length === 0) {
            return;
        }
        // Lazily created: the first non-empty card list means the track
        // exists. A margin of roughly one card lets the next card's answer
        // arrive before the user scrolls to it. Observing fires an initial
        // notification for every target, which settles the visible set.
        const margin = '0px 160px 0px 160px';
        this.intersectionObserver ??= new IntersectionObserver(
            (entries) => this.onCardsIntersect(entries),
            this.observeCardsInViewport()
                ? { scrollMargin: margin }
                : { root: this.track().nativeElement, rootMargin: margin }
        );
        for (const element of elements) {
            this.intersectionObserver.observe(element.nativeElement);
        }
    }

    private onCardsIntersect(entries: IntersectionObserverEntry[]): void {
        if (!this.intersectionObserver) return;
        for (const entry of entries) {
            const id = (entry.target as HTMLElement).dataset['cardId'];
            if (!id) continue;
            if (entry.isIntersecting) {
                this.visibleCardIds.add(id);
            } else {
                this.visibleCardIds.delete(id);
            }
        }
        this.emitVisibleCards();
    }

    private emitVisibleCards(): void {
        const visible = this.items().filter((card) =>
            this.visibleCardIds.has(card.id)
        );
        const signature = visible.map((card) => card.id).join(' ');
        if (signature === this.lastVisibleSignature) return;
        this.lastVisibleSignature = signature;
        this.visibleCardsChanged.emit(visible);
    }

    onScroll(): void {
        this.updateScrollState();
    }

    /**
     * Brings a card that receives keyboard or programmatic focus (Tab or
     * `focus()`) fully into view; focus caused by a mouse or touch press
     * leaves the rail where it is.
     * Chromium skips its own focus scroll when 32px or more of the element
     * already shows, which left a card partly hidden under the edge fade
     * when the rail overflows by less than a card. A plain "nearest" scroll
     * is not enough either: mandatory snapping can round it back to where
     * the card is still cut off. So the rail moves to the first card-start
     * snap position that reveals the whole card. The visible area is the
     * viewport, not the track, whose padding bleeds under the fades.
     */
    onTrackFocusIn(event: FocusEvent): void {
        if (this.isFocusFromPointerPress(event)) return;
        const card =
            event.target instanceof Element
                ? event.target.closest<HTMLElement>('.rail__card')
                : null;
        if (!card) return;
        const track = this.track().nativeElement;
        const visible = this.viewport().nativeElement.getBoundingClientRect();
        const rect = card.getBoundingClientRect();
        const hiddenLeft = rect.left < visible.left - 1;
        if (!hiddenLeft && rect.right <= visible.right + 1) return;

        // Scroll offset that aligns an element's start with the visible
        // edge — where `scroll-padding-inline-start` makes each card snap.
        const snapOffset = (element: HTMLElement) =>
            track.scrollLeft +
            element.getBoundingClientRect().left -
            visible.left;
        const maxLeft = track.scrollWidth - track.clientWidth;
        let left = maxLeft;
        // A card wider than the visible area (a narrow window, or zoom) can
        // never fit: show its start rather than a later card's snap point,
        // which would move it offscreen.
        if (
            hiddenLeft ||
            rect.right - rect.left > visible.right - visible.left
        ) {
            left = snapOffset(card);
        } else {
            const needed = track.scrollLeft + rect.right - visible.right;
            for (const { nativeElement } of this.cardElements()) {
                const offset = snapOffset(nativeElement);
                if (offset >= needed - 1) {
                    left = offset;
                    break;
                }
            }
        }
        track.scrollTo({
            left: Math.max(0, Math.min(left, maxLeft)),
            behavior: 'auto',
        });
    }

    onTrackPointerDown(event: PointerEvent): void {
        this.pointerPress = {
            timeStamp: event.timeStamp,
            touch: event.pointerType === 'touch',
        };
    }

    /**
     * A press focuses the card it lands on too, but scrolling then would
     * slide the card from under the pointer and lose the click. A mouse or
     * pen focuses on the mousedown right after the pointerdown; a tap only
     * with the compatibility mouse events once the finger lifts, so it gets
     * the CDK FocusMonitor's 650ms touch buffer. Focus later than that, such
     * as `focus()` after a click elsewhere, is not the press's. Only
     * timestamps are compared: nothing in the DOM changes before the click.
     */
    private isFocusFromPointerPress(event: FocusEvent): boolean {
        const press = this.pointerPress;
        if (!press) return false;
        const elapsed = event.timeStamp - press.timeStamp;
        return elapsed >= 0 && elapsed <= (press.touch ? 650 : 100);
    }

    scrollBy(direction: 1 | -1): void {
        const el = this.track().nativeElement;
        el.scrollBy({
            left: direction * el.clientWidth * 0.85,
            behavior: smoothScrollBehavior(),
        });
    }

    markFailed({ id, imageUrl }: DashboardRailCard): void {
        if (!imageUrl) return;
        if (this.manageImageFailures()) {
            this.failedImages.update((state) =>
                state[id] === imageUrl ? state : { ...state, [id]: imageUrl }
            );
        }
        this.imageFailed.emit({ id, imageUrl });
    }

    stopActionEvent(event: Event): void {
        event.stopPropagation();
    }

    /**
     * Right-click on a card with actions opens the same menu as its ⋮
     * button, at the pointer. The keyboard context-menu key reports no
     * pointer position, so it opens under the card's top-right corner,
     * where ⋮ sits. Cards without actions keep the browser's own menu.
     */
    openContextMenu(card: DashboardRailCard, event: MouseEvent): void {
        if (!card.actions?.length) {
            return;
        }
        event.preventDefault();
        event.stopPropagation();

        const trigger = this.contextMenuTrigger();
        if (trigger.menuOpen) {
            trigger.closeMenu();
        }

        const fromKeyboard = event.button !== 2 && !event.clientX;
        const box = (
            event.currentTarget as HTMLElement | null
        )?.getBoundingClientRect?.();
        const point =
            fromKeyboard && box
                ? { x: box.right, y: box.top }
                : { x: event.clientX, y: event.clientY };
        // Placed and fed directly, not through bindings: the overlay reads
        // the anchor's position as it opens, before change detection runs.
        const anchor = this.contextMenuAnchor().nativeElement;
        anchor.style.left = `${point.x}px`;
        anchor.style.top = `${point.y}px`;
        const active = document.activeElement;
        this.contextMenuFocusOrigin =
            active instanceof HTMLElement && active !== document.body
                ? active
                : null;
        trigger.menuData = { card };
        trigger.openMenu();
    }

    /**
     * The anchor is a hidden point, so Material cannot return focus to it:
     * hand focus back to what held it when the menu opened (the card link,
     * for the keyboard context-menu key), unless the user moved it since.
     */
    restoreContextMenuFocus(): void {
        const origin = this.contextMenuFocusOrigin;
        this.contextMenuFocusOrigin = null;
        if (!origin?.isConnected) return;
        const active = document.activeElement;
        if (
            !active ||
            active === document.body ||
            active.closest('.mat-mdc-menu-panel')
        ) {
            origin.focus({ preventScroll: true });
        }
    }

    /** Prefix stripping applies to live-channel cards only, never VOD/series. */
    protected cardTitle(card: DashboardRailCard): string {
        return applyChannelNameStrip(
            card.title,
            card.contentType === 'live' &&
                this.settingsStore.stripCountryPrefix?.()
        );
    }

    /**
     * The click must reach the menu panel: that is how `mat-menu` closes
     * after an item is chosen. The panel lives in the overlay, outside the
     * card, so letting it bubble cannot trigger the card's link.
     */
    selectAction(card: DashboardRailCard, action: DashboardRailAction): void {
        this.actionSelected.emit({ card, action });
    }

    private updateScrollState(): void {
        const el = this.track().nativeElement;
        this.canScrollLeft.set(el.scrollLeft > 4);
        this.canScrollRight.set(
            el.scrollLeft + el.clientWidth < el.scrollWidth - 4
        );
    }

    private scheduleResetToStart(): void {
        this.cancelPendingReset();
        this.resetFrameId = requestAnimationFrame(() => {
            this.resetFrameId = null;
            this.settleFrameId = requestAnimationFrame(() => {
                this.settleFrameId = null;
                const el = this.track().nativeElement;
                el.scrollTo({ left: 0, behavior: 'auto' });
                this.updateScrollState();
            });
        });
    }

    private cancelPendingReset(): void {
        if (this.resetFrameId !== null) {
            cancelAnimationFrame(this.resetFrameId);
            this.resetFrameId = null;
        }
        if (this.settleFrameId !== null) {
            cancelAnimationFrame(this.settleFrameId);
            this.settleFrameId = null;
        }
    }
}
