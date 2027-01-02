import { Component, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { StandbyMascot } from './standby-art';
import { StandbyViewComponent } from './standby-view.component';

@Component({
    imports: [StandbyViewComponent],
    template: `
        <app-standby-view
            [mascot]="mascot()"
            plate="Ready to air"
            heading="Welcome"
            description="Add a source to start."
            [headingLevel]="level()"
            [align]="align()"
        >
            <button type="button" data-standby-wire>Add M3U</button>
        </app-standby-view>
    `,
})
class HostComponent {
    readonly mascot = signal<StandbyMascot>('welcome');
    readonly level = signal<1 | 2>(2);
    readonly align = signal<'end' | 'center'>('end');
}

describe('StandbyViewComponent', () => {
    let fixture: ComponentFixture<HostComponent>;
    let host: HTMLElement;

    beforeEach(() => {
        TestBed.configureTestingModule({ imports: [HostComponent] });
        fixture = TestBed.createComponent(HostComponent);
        host = fixture.nativeElement;
        fixture.detectChanges();
    });

    it('renders the plate, the heading, the description and the content', () => {
        expect(host.querySelector('.standby__plate')?.textContent?.trim()).toBe(
            'Ready to air'
        );
        expect(host.querySelector('h2')?.textContent?.trim()).toBe('Welcome');
        expect(
            host.querySelector('.standby__description')?.textContent
        ).toContain('Add a source to start.');
        expect(
            host.querySelector('.standby__copy button')?.textContent
        ).toContain('Add M3U');
    });

    it('names the page with an h1 when asked', () => {
        fixture.componentInstance.level.set(1);
        fixture.detectChanges();

        expect(host.querySelector('h1')?.textContent?.trim()).toBe('Welcome');
        expect(host.querySelector('h2')).toBeNull();
    });

    it('shows the drawing of its mascot, hidden from assistive tech', () => {
        const image = () =>
            host.querySelector<HTMLImageElement>('.standby__mascot-image');
        expect(image()?.getAttribute('src')).toBe(
            'assets/images/mascot/welcome.webp'
        );
        expect(host.querySelectorAll('.standby__ring')).toHaveLength(5);
        expect(
            host.querySelector('.standby__mascot')?.getAttribute('aria-hidden')
        ).toBe('true');

        fixture.componentInstance.mascot.set('sources');
        fixture.detectChanges();

        expect(image()?.getAttribute('src')).toBe(
            'assets/images/mascot/sources.webp'
        );
        expect(host.querySelectorAll('.standby__ring')).toHaveLength(3);
    });

    it('drops a drawing that fails to load and tries the next one', () => {
        const image = () =>
            host.querySelector<HTMLImageElement>('.standby__mascot-image');
        image()?.dispatchEvent(new Event('error'));
        fixture.detectChanges();
        expect(image()).toBeNull();
        expect(host.querySelector('.standby__waves')).not.toBeNull();

        fixture.componentInstance.mascot.set('favorites');
        fixture.detectChanges();
        expect(image()?.getAttribute('src')).toBe(
            'assets/images/mascot/favorites.webp'
        );
    });

    it('centres a long block on request', () => {
        const view = host.querySelector('app-standby-view');
        expect(view?.classList).not.toContain('app-standby-view--center');

        fixture.componentInstance.align.set('center');
        fixture.detectChanges();

        expect(view?.classList).toContain('app-standby-view--center');
    });

    it('draws no wires while nothing has a size (a test DOM)', () => {
        expect(host.querySelectorAll('.standby__wire')).toHaveLength(0);
    });

    describe('with a laid out page', () => {
        const rect = (
            left: number,
            top: number,
            width: number,
            height: number
        ): DOMRect =>
            ({
                left,
                top,
                width,
                height,
                right: left + width,
                bottom: top + height,
                x: left,
                y: top,
                toJSON: () => ({}),
            }) as DOMRect;
        const original = globalThis.ResizeObserver;
        let observed: Element[];
        let notify: () => void;
        let cardHeight: number;

        beforeEach(() => {
            observed = [];
            cardHeight = 80;
            globalThis.ResizeObserver = class {
                constructor(callback: ResizeObserverCallback) {
                    notify = () =>
                        callback([], this as unknown as ResizeObserver);
                }
                observe(element: Element): void {
                    observed.push(element);
                }
                unobserve(): void {
                    return;
                }
                disconnect(): void {
                    return;
                }
            } as unknown as typeof ResizeObserver;
            vi.spyOn(
                HTMLElement.prototype,
                'getBoundingClientRect'
            ).mockImplementation(function (this: HTMLElement) {
                if (this.hasAttribute('data-standby-wire')) {
                    return rect(40, 300, 300, cardHeight);
                }
                if (this.classList.contains('standby__mascot')) {
                    return rect(700, 200, 500, 500);
                }
                return rect(0, 0, 1200, 700);
            });

            fixture = TestBed.createComponent(HostComponent);
            fixture.componentInstance.mascot.set('sources');
            host = fixture.nativeElement;
            fixture.detectChanges();
        });

        afterEach(() => {
            globalThis.ResizeObserver = original;
            vi.restoreAllMocks();
        });

        const wire = () =>
            host.querySelector('.standby__wire')?.getAttribute('d');

        it('follows a card that changes height while the page keeps its size', () => {
            const card = host.querySelector('[data-standby-wire]');
            const before = wire();
            expect(before).toBeTruthy();
            expect(observed).toContain(card);
            expect(observed).toContain(host.querySelector('.standby__copy'));

            cardHeight = 160;
            notify();
            fixture.detectChanges();

            expect(wire()).toBeTruthy();
            expect(wire()).not.toBe(before);
        });
    });
});
