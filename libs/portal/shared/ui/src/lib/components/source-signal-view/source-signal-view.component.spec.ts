import { TestBed } from '@angular/core/testing';
import { SourceSignalViewComponent } from './source-signal-view.component';
import * as painter from './source-signal-painter';

describe('SourceSignalViewComponent', () => {
    let paint: jest.SpyInstance;

    beforeEach(() => {
        jest.useFakeTimers();
        paint = jest
            .spyOn(painter, 'paintSourceSignal')
            .mockImplementation(() => undefined);
    });

    afterEach(() => {
        paint.mockRestore();
        jest.useRealTimers();
    });

    function render(kind: painter.SourceSignalKind = 'no-signal') {
        const fixture = TestBed.createComponent(SourceSignalViewComponent);
        fixture.componentRef.setInput('kind', kind);
        fixture.componentRef.setInput('plate', 'No signal');
        fixture.componentRef.setInput('sourceName', 'Demo source');
        fixture.componentRef.setInput(
            'heading',
            'Demo source is not answering'
        );
        fixture.componentRef.setInput('description', 'It may be down.');
        fixture.componentRef.setInput('note', 'Next try in 0:30');
        fixture.detectChanges();
        TestBed.tick();
        return fixture;
    }

    it('announces the cause with plate, heading, description and note', () => {
        const element: HTMLElement = render().nativeElement;
        const copy = element.querySelector(
            '.source-signal__copy'
        ) as HTMLElement;

        expect(element.getAttribute('data-signal')).toBe('no-signal');
        expect(copy.textContent).toContain('No signal');
        expect(copy.textContent).toContain('Demo source');
        expect(element.querySelector('h2')?.textContent?.trim()).toBe(
            'Demo source is not answering'
        );
        expect(copy.textContent).toContain('It may be down.');
        expect(copy.textContent).toContain('Next try in 0:30');
        // The countdown ticks every second; it must not re-trigger the alert.
        const alert = element.querySelector('[role="alert"]') as HTMLElement;
        expect(alert.textContent).toContain('Demo source is not answering');
        expect(alert.textContent).not.toContain('Next try');
    });

    it('paints the pane and the mascot screen, then keeps animating', () => {
        render();
        const first = paint.mock.calls.length;
        // Both canvases get a frame right away.
        expect(first).toBeGreaterThanOrEqual(2);

        jest.advanceTimersByTime(1000);
        expect(paint.mock.calls.length).toBeGreaterThan(first);
    });

    it('stops animating once destroyed', () => {
        const fixture = render();
        fixture.destroy();
        const calls = paint.mock.calls.length;
        jest.advanceTimersByTime(1000);
        expect(paint.mock.calls.length).toBe(calls);
    });

    it('paints one still frame when motion is reduced', () => {
        const matchMedia = window.matchMedia;
        window.matchMedia = ((query: string) => ({
            matches: query.includes('reduce'),
            media: query,
            addEventListener: jest.fn(),
            removeEventListener: jest.fn(),
        })) as unknown as typeof window.matchMedia;
        try {
            render();
            const calls = paint.mock.calls.length;
            expect(calls).toBeGreaterThan(0);
            jest.advanceTimersByTime(1000);
            expect(paint.mock.calls.length).toBe(calls);
        } finally {
            window.matchMedia = matchMedia;
        }
    });
});
