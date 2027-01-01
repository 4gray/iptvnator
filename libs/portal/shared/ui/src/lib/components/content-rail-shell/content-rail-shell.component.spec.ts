import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { TranslateModule } from '@ngx-translate/core';
import { RAIL_CHEVRON_BLUR_KILL_SWITCH_KEY } from '@iptvnator/ui/components';
import { ContentRailShellComponent } from './content-rail-shell.component';

describe('ContentRailShellComponent', () => {
    const observers: { observe: jest.Mock; disconnect: jest.Mock }[] = [];
    const originalResizeObserver = globalThis.ResizeObserver;

    beforeEach(async () => {
        observers.length = 0;
        globalThis.ResizeObserver = class {
            observe = jest.fn();
            disconnect = jest.fn();
            constructor() {
                observers.push(this);
            }
        } as unknown as typeof ResizeObserver;

        await TestBed.configureTestingModule({
            imports: [ContentRailShellComponent, TranslateModule.forRoot()],
            providers: [provideRouter([])],
        }).compileComponents();
    });

    afterEach(() => {
        globalThis.ResizeObserver = originalResizeObserver;
        localStorage.removeItem(RAIL_CHEVRON_BLUR_KILL_SWITCH_KEY);
    });

    const render = () => {
        const fixture = TestBed.createComponent(ContentRailShellComponent);
        fixture.componentRef.setInput('label', 'Synthetic rail');
        fixture.detectChanges();
        return fixture;
    };
    const chevrons = (fixture: ReturnType<typeof render>): HTMLElement[] =>
        Array.from(fixture.nativeElement.querySelectorAll('.rail__chev'));
    const track = (fixture: ReturnType<typeof render>): HTMLElement =>
        fixture.nativeElement.querySelector('.rail__track');

    it('uses the dense chevron fill by default', () => {
        const fixture = render();

        expect(chevrons(fixture)).toHaveLength(2);
        expect(
            chevrons(fixture).some((el) =>
                el.classList.contains('rail__chev--legacy-blur')
            )
        ).toBe(false);
    });

    it('restores the blurred chevrons behind the kill switch', () => {
        localStorage.setItem(RAIL_CHEVRON_BLUR_KILL_SWITCH_KEY, 'legacy');
        const fixture = render();

        const legacy = chevrons(fixture);
        expect(legacy).toHaveLength(2);
        expect(
            legacy.every((el) =>
                el.classList.contains('rail__chev--legacy-blur')
            )
        ).toBe(true);
    });

    it('shows a chevron only towards content that is scrolled out of view', () => {
        const fixture = render();
        const el = track(fixture);
        Object.defineProperties(el, {
            clientWidth: { configurable: true, value: 400 },
            scrollWidth: { configurable: true, value: 1200 },
        });
        el.scrollLeft = 0;
        el.dispatchEvent(new Event('scroll'));
        fixture.detectChanges();

        expect(fixture.componentInstance.canScrollLeft()).toBe(false);
        expect(fixture.componentInstance.canScrollRight()).toBe(true);

        el.scrollLeft = 800;
        el.dispatchEvent(new Event('scroll'));
        fixture.detectChanges();

        expect(fixture.componentInstance.canScrollLeft()).toBe(true);
        expect(fixture.componentInstance.canScrollRight()).toBe(false);
    });

    it('pages the track by most of its width in either direction', () => {
        const fixture = render();
        const el = track(fixture);
        Object.defineProperty(el, 'clientWidth', {
            configurable: true,
            value: 400,
        });
        el.scrollBy = jest.fn();

        chevrons(fixture)[1].click();
        chevrons(fixture)[0].click();

        expect(el.scrollBy).toHaveBeenNthCalledWith(1, {
            left: 340,
            behavior: 'smooth',
        });
        expect(el.scrollBy).toHaveBeenNthCalledWith(2, {
            left: -340,
            behavior: 'smooth',
        });
    });

    it('jumps instead of gliding under reduced motion', () => {
        const original = window.matchMedia;
        window.matchMedia = jest.fn((query: string) => ({
            matches: query === '(prefers-reduced-motion: reduce)',
        })) as unknown as typeof window.matchMedia;
        try {
            const fixture = render();
            const el = track(fixture);
            el.scrollBy = jest.fn();

            chevrons(fixture)[1].click();

            expect(el.scrollBy).toHaveBeenCalledWith(
                expect.objectContaining({ behavior: 'auto' })
            );
        } finally {
            window.matchMedia = original;
        }
    });

    it('stops observing the track when destroyed', () => {
        const fixture = render();
        expect(observers[0].observe).toHaveBeenCalledWith(track(fixture));

        fixture.destroy();

        expect(observers[0].disconnect).toHaveBeenCalled();
    });
});
