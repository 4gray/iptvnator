import {
    DestroyRef,
    Directive,
    ElementRef,
    afterRenderEffect,
    inject,
    input,
    output,
} from '@angular/core';

/**
 * Reports which cards of a list are on screen, as indexes into the rendered
 * order, so the host asks the guide only for the channels a person can see.
 */
@Directive({ selector: '[appVisibleCards]' })
export class VisibleCardsDirective {
    /** Selector of one card inside the host. */
    readonly appVisibleCards = input.required<string>();
    /** Changes whenever the rendered cards change. */
    readonly visibleCardsKey = input<unknown>(null);
    readonly visibleCardsChange = output<readonly number[]>();

    private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
    private cards: Element[] = [];
    private readonly onScreen = new Set<Element>();

    constructor() {
        const observer =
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

        afterRenderEffect(() => {
            this.visibleCardsKey();
            const next = Array.from(
                this.host.nativeElement.querySelectorAll(this.appVisibleCards())
            );
            const kept = new Set(next);
            for (const card of this.cards) {
                if (kept.has(card)) continue;
                observer?.unobserve(card);
                this.onScreen.delete(card);
            }
            const known = new Set(this.cards);
            this.cards = next;
            if (!observer) {
                // No observer (old engines, tests): every card counts.
                this.visibleCardsChange.emit(next.map((_, index) => index));
                return;
            }
            for (const card of next) {
                if (!known.has(card)) observer.observe(card);
            }
        });

        inject(DestroyRef).onDestroy(() => observer?.disconnect());
    }

    private report(): void {
        const indexes: number[] = [];
        this.cards.forEach((card, index) => {
            if (this.onScreen.has(card)) indexes.push(index);
        });
        this.visibleCardsChange.emit(indexes);
    }
}
