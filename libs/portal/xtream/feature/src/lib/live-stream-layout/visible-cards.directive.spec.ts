import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { VisibleCardsDirective } from './visible-cards.directive';

@Component({
    imports: [VisibleCardsDirective],
    template: `
        <div
            appVisibleCards=".card"
            [visibleCardsKey]="cards()"
            (visibleCardsChange)="visible.set($event)"
        >
            @for (card of cards(); track card) {
                <div class="card">{{ card }}</div>
            }
        </div>
    `,
})
class HostComponent {
    readonly cards = signal(['a', 'b', 'c']);
    readonly visible = signal<readonly number[]>([]);
}

describe('VisibleCardsDirective', () => {
    type Callback = (entries: Partial<IntersectionObserverEntry>[]) => void;
    let callback: Callback;
    const observe = jest.fn();
    const unobserve = jest.fn();
    const disconnect = jest.fn();
    const original = globalThis.IntersectionObserver;

    afterEach(() => {
        globalThis.IntersectionObserver = original;
        jest.clearAllMocks();
    });

    function render() {
        const fixture = TestBed.createComponent(HostComponent);
        fixture.detectChanges();
        TestBed.tick();
        return fixture;
    }

    it('reports every card where the engine cannot observe', () => {
        (
            globalThis as { IntersectionObserver?: unknown }
        ).IntersectionObserver = undefined;

        expect(render().componentInstance.visible()).toEqual([0, 1, 2]);
    });

    it('reports the cards on screen and follows a changed list', () => {
        globalThis.IntersectionObserver = jest.fn((next: Callback) => {
            callback = next;
            return { observe, unobserve, disconnect };
        }) as unknown as typeof IntersectionObserver;
        const fixture = render();
        const cards = () =>
            Array.from(
                (fixture.nativeElement as HTMLElement).querySelectorAll('.card')
            );
        expect(observe).toHaveBeenCalledTimes(3);

        callback([
            { target: cards()[0], isIntersecting: true },
            { target: cards()[2], isIntersecting: true },
        ]);
        expect(fixture.componentInstance.visible()).toEqual([0, 2]);

        fixture.componentInstance.cards.set(['b', 'c', 'd']);
        fixture.detectChanges();
        TestBed.tick();
        expect(unobserve).toHaveBeenCalledTimes(1);
        expect(observe).toHaveBeenCalledTimes(4);
        callback([{ target: cards()[2], isIntersecting: true }]);
        expect(fixture.componentInstance.visible()).toEqual([1, 2]);

        fixture.destroy();
        expect(disconnect).toHaveBeenCalled();
    });
});
