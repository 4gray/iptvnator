import { DOCUMENT } from '@angular/common';
import {
    afterNextRender,
    ChangeDetectionStrategy,
    Component,
    computed,
    DestroyRef,
    ElementRef,
    inject,
    input,
    NgZone,
    output,
    signal,
    viewChild,
} from '@angular/core';
import { MatButton } from '@angular/material/button';
import { MatIcon } from '@angular/material/icon';
import {
    STANDBY_ART,
    STANDBY_ART_UNITS,
    StandbyBox,
    StandbyMascot,
    standbyRings,
    standbyWirePaths,
} from './standby-art';

/** The heart of the `hearts` motif, in a 24-unit box. */
const HEART_PATH =
    'M12 20.5s-7.6-4.5-9.6-9.1C1 8 3 4.5 6.6 4.5c2.3 0 4 1.3 5.4 3.2 1.4-1.9 3.1-3.2 5.4-3.2C21 4.5 23 8 21.6 11.4c-2 4.6-9.6 9.1-9.6 9.1z';

/** Marks a projected card that a signal wire starts from. */
const STANDBY_WIRE_ATTRIBUTE = 'data-standby-wire';
const WIRE_SELECTOR = `[${STANDBY_WIRE_ATTRIBUTE}]`;

/**
 * A page that has nothing to show yet because nothing was added, drawn as a
 * station before its broadcast starts (UI guidelines, Standby Screen): the
 * mascot in the lower corner with signal waves leaving its antennas, and a
 * block with a plate, a heading, a description and the host's content
 * (actions, lists). Unlike the Source Signal Screen it lives in the app
 * theme. Callers pass translated text.
 *
 * A projected element marked `data-standby-wire` gets a dotted signal wire
 * to the mascot, where the drawing has a plug; the wire of the hovered or
 * focused card lights up.
 *
 * A drawing with a motif (Favorites, History) adds a small scene of cards
 * above the mascot where the pane is tall enough.
 */
@Component({
    selector: 'app-standby-view',
    templateUrl: './standby-view.component.html',
    styleUrl: './standby-view.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [MatButton, MatIcon],
    host: {
        '[class.app-standby-view--center]': "align() === 'center'",
        '[class.app-standby-view--start]': "align() === 'start'",
        '[class.app-standby-view--paused]': 'paused()',
    },
})
export class StandbyViewComponent {
    private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
    private readonly zone = inject(NgZone);
    private readonly document = inject(DOCUMENT);

    readonly mascot = input.required<StandbyMascot>();
    /** Short station label, e.g. "Ready to air"; shown in capitals. */
    readonly plate = input.required<string>();
    readonly heading = input.required<string>();
    /** 1 where the screen is the whole page and nothing else names it. */
    readonly headingLevel = input<1 | 2>(2);
    readonly description = input<string | null>(null);
    /** `end` sits the block on the bottom edge; `center` suits a long one. */
    readonly align = input<'end' | 'center' | 'start'>('end');
    /** The accent button under the description; none without a label. */
    readonly actionLabel = input<string | null>(null);
    readonly actionIcon = input<string | null>(null);
    readonly secondaryLabel = input<string | null>(null);
    readonly secondaryIcon = input<string | null>(null);
    readonly action = output<void>();
    readonly secondaryAction = output<void>();

    protected readonly viewBox = `0 0 ${STANDBY_ART_UNITS} ${STANDBY_ART_UNITS}`;
    protected readonly art = computed(() => STANDBY_ART[this.mascot()]);
    /**
     * The drawing that did not load (offline, server away). The browser's
     * broken-image box is worse than no mascot; the waves and the copy stay.
     */
    protected readonly failedArt = signal<string | null>(null);
    protected readonly rings = computed(() => standbyRings(this.art()));
    protected readonly heartPath = HEART_PATH;
    protected readonly sparks = ['a', 'b', 'c'] as const;
    protected readonly wires = signal<readonly string[]>([]);
    protected readonly liveWire = signal(-1);
    /** Nobody sees a hidden document, so its waves and wires hold still. */
    protected readonly paused = signal(this.document.hidden);

    private readonly mascotBox =
        viewChild.required<ElementRef<HTMLElement>>('mascotBox');
    private readonly scroller =
        viewChild.required<ElementRef<HTMLElement>>('scroller');
    private resizeObserver: ResizeObserver | null = null;
    private readonly watchedCards = new Set<HTMLElement>();

    constructor() {
        const destroyRef = inject(DestroyRef);
        afterNextRender(() => {
            const host = this.host.nativeElement;
            const measure = (): void => this.measureWires();
            const point = (event: Event): void => this.pointAt(event.target);
            const leave = (): void => this.liveWire.set(-1);
            const visibility = (): void =>
                this.paused.set(this.document.hidden);
            const observer =
                typeof ResizeObserver === 'undefined'
                    ? null
                    : new ResizeObserver(measure);
            this.resizeObserver = observer;
            // Layout work only: nothing here needs a change detection pass
            // until a wire actually changes.
            this.zone.runOutsideAngular(() => {
                observer?.observe(host);
                observer?.observe(this.mascotBox().nativeElement);
                // The block grows when cards come, go or rewrap (a late
                // font, a longer translation) while the host keeps its size.
                const copy = this.scroller().nativeElement.firstElementChild;
                if (copy) observer?.observe(copy);
                this.scroller().nativeElement.addEventListener(
                    'scroll',
                    measure,
                    { passive: true }
                );
                host.addEventListener('pointerover', point);
                host.addEventListener('focusin', point);
                host.addEventListener('pointerleave', leave);
                host.addEventListener('focusout', leave);
            });
            this.document.addEventListener('visibilitychange', visibility);
            measure();
            destroyRef.onDestroy(() => {
                observer?.disconnect();
                this.document.removeEventListener(
                    'visibilitychange',
                    visibility
                );
            });
        });
    }

    private cards(): HTMLElement[] {
        return Array.from(
            this.host.nativeElement.querySelectorAll<HTMLElement>(WIRE_SELECTOR)
        );
    }

    /** A card can change height on its own, which moves its wire. */
    private watchCards(cards: readonly HTMLElement[]): void {
        const observer = this.resizeObserver;
        if (!observer) return;
        const present = new Set(cards);
        for (const card of this.watchedCards) {
            if (present.has(card)) continue;
            observer.unobserve(card);
            this.watchedCards.delete(card);
        }
        for (const card of cards) {
            if (this.watchedCards.has(card)) continue;
            this.watchedCards.add(card);
            observer.observe(card);
        }
    }

    private measureWires(): void {
        const plug = this.art().plug;
        const cards = plug ? this.cards() : [];
        this.watchCards(cards);
        const frame = this.host.nativeElement.getBoundingClientRect();
        const box = (element: HTMLElement): StandbyBox => {
            const rect = element.getBoundingClientRect();
            return {
                left: rect.left - frame.left,
                top: rect.top - frame.top,
                width: rect.width,
                height: rect.height,
            };
        };
        const next = standbyWirePaths(
            cards.map(box),
            box(this.mascotBox().nativeElement),
            plug
        );
        const current = this.wires();
        if (
            next.length !== current.length ||
            next.some((path, index) => path !== current[index])
        ) {
            this.wires.set(next);
        }
    }

    private pointAt(target: EventTarget | null): void {
        const card =
            target instanceof Element ? target.closest(WIRE_SELECTOR) : null;
        const index = card ? this.cards().indexOf(card as HTMLElement) : -1;
        if (index !== this.liveWire()) this.liveWire.set(index);
    }
}
