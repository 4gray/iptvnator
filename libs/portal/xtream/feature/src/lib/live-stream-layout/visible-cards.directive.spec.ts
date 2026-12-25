import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { VisibleCardsDirective } from './visible-cards.directive';

@Component({
    imports: [VisibleCardsDirective],
    template: `
        <div
            appVisibleCards=".card"
            [visibleCardsKey]="cards()"
            [visibleCardsCleared]="cleared"
            (visibleCardsChange)="visible.set($event)"
        >
            @for (card of cards(); track $index) {
                <div class="card" [attr.data-catalog-focus-key]="card">
                    {{ card }}
                </div>
            }
        </div>
    `,
})
class HostComponent {
    readonly cards = signal(['a', 'b', 'c']);
    readonly visible = signal<readonly string[]>([]);
    readonly cleared = jest.fn();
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

        expect(render().componentInstance.visible()).toEqual(['a', 'b', 'c']);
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
        expect(fixture.componentInstance.visible()).toEqual(['a', 'c']);

        // The cards are kept and show other items: no intersection change,
        // yet the report follows what they show now.
        fixture.componentInstance.cards.set(['b', 'c', 'd']);
        fixture.detectChanges();
        TestBed.tick();
        expect(observe).toHaveBeenCalledTimes(3);
        expect(fixture.componentInstance.visible()).toEqual(['b', 'd']);

        fixture.componentInstance.cards.set(['b']);
        fixture.detectChanges();
        TestBed.tick();
        expect(unobserve).toHaveBeenCalledTimes(2);
        expect(fixture.componentInstance.visible()).toEqual(['b']);

        fixture.destroy();
        expect(disconnect).toHaveBeenCalled();
        expect(fixture.componentInstance.cleared).toHaveBeenCalledTimes(1);
    });

    it('stays quiet while the cards on screen are the same', () => {
        const fixture = render();
        const set = jest.spyOn(fixture.componentInstance.visible, 'set');

        fixture.componentInstance.cards.set(['a', 'b', 'c']);
        fixture.detectChanges();
        TestBed.tick();

        expect(set).not.toHaveBeenCalled();
    });
});
