import {
    DestroyRef,
    Directive,
    ElementRef,
    afterRenderEffect,
    inject,
    input,
    output,
} from '@angular/core';

/** The attribute a card carries to say which item it shows. */
const VISIBLE_CARD_KEY_ATTRIBUTE = 'data-catalog-focus-key';

/**
 * Reports which cards of a list are on screen, by the key each card carries,
 * so the host asks the guide only for the channels a person can see. Keys are
 * read when reporting: a card that is kept and given another channel, or a
 * windowed grid that swaps its cards while scrolling, reports what it shows now.
 */
@Directive({ selector: '[appVisibleCards]' })
export class VisibleCardsDirective {
    /** Selector of one card inside the host. */
    readonly appVisibleCards = input.required<string>();
    /** Changes whenever the rendered items change. */
    readonly visibleCardsKey = input<unknown>(null);
    /** Called when the list goes away: nothing of it is on screen any more. */
    readonly visibleCardsCleared = input<(() => void) | null>(null);
    readonly visibleCardsChange = output<readonly string[]>();

    private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
    private cards: Element[] = [];
    private readonly onScreen = new Set<Element>();
    private reported = '';
    private readonly observer =
        typeof IntersectionObserver === 'undefined'
            ? null
            : new IntersectionObserver(
                  (entries) => {
                      for (const entry of entries) {
                          if (entry.isIntersecting) {
                              this.onScreen.add(entry.target);
                          } else {
                              this.onScreen.delete(entry.target);
                          }
                      }
                      this.report();
                  },
                  { rootMargin: '200px 0px' }
              );

    constructor() {
        afterRenderEffect(() => {
            this.visibleCardsKey();
            this.reconcile();
        });

        // A windowed grid replaces its cards on scroll with the same items.
        const mutations =
            typeof MutationObserver === 'undefined'
                ? null
                : new MutationObserver(() => this.reconcile());
        mutations?.observe(this.host.nativeElement, {
            childList: true,
            subtree: true,
        });

        inject(DestroyRef).onDestroy(() => {
            this.observer?.disconnect();
            mutations?.disconnect();
            this.visibleCardsCleared()?.();
        });
    }

    private reconcile(): void {
        const next = Array.from(
            this.host.nativeElement.querySelectorAll(this.appVisibleCards())
        );
        const kept = new Set(next);
        for (const card of this.cards) {
            if (kept.has(card)) continue;
            this.observer?.unobserve(card);
            this.onScreen.delete(card);
        }
        const known = new Set(this.cards);
        this.cards = next;
        for (const card of next) {
            if (!known.has(card)) this.observer?.observe(card);
        }
        this.report();
    }

    private report(): void {
        // No observer (old engines, tests): every card counts.
        const shown = this.observer
            ? this.cards.filter((card) => this.onScreen.has(card))
            : this.cards;
        const keys = shown
            .map((card) => card.getAttribute(VISIBLE_CARD_KEY_ATTRIBUTE))
            .filter((key): key is string => key !== null);
        // The host may render again from what it is told here: an unchanged
        // report must not start another round.
        const signature = keys.join('\n');
        if (signature === this.reported) return;
        this.reported = signature;
        this.visibleCardsChange.emit(keys);
    }
}
