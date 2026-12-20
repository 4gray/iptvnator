import { OverlayContainer } from '@angular/cdk/overlay';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import {
    CatalogSyncIndicatorComponent,
    CatalogSyncView,
} from './catalog-sync-indicator.component';

const view: CatalogSyncView = {
    title: 'Syncing catalog',
    status: 'The rest loads in the background.',
    ariaLabel: 'Catalog sync: 50%',
    percent: 50,
    rows: [
        {
            id: 'live',
            label: 'Live TV',
            state: 'done',
            percent: 100,
            detail: 'Done',
        },
        {
            id: 'vod',
            label: 'Movies',
            state: 'running',
            percent: 50,
            detail: '10 of 20',
        },
        {
            id: 'series',
            label: 'Series',
            state: 'queued',
            percent: null,
            detail: 'Queued',
        },
    ],
    actionLabel: 'Stop sync',
};

describe('CatalogSyncIndicatorComponent', () => {
    let fixture: ComponentFixture<CatalogSyncIndicatorComponent>;
    let overlay: HTMLElement;

    beforeEach(() => {
        TestBed.configureTestingModule({
            imports: [CatalogSyncIndicatorComponent],
        });
        fixture = TestBed.createComponent(CatalogSyncIndicatorComponent);
        fixture.componentRef.setInput('view', view);
        fixture.detectChanges();
        overlay = TestBed.inject(OverlayContainer).getContainerElement();
    });

    function trigger(): HTMLButtonElement {
        return fixture.nativeElement.querySelector(
            '[data-test-id="catalog-sync-indicator"]'
        );
    }

    function panel(): HTMLElement | null {
        return overlay.querySelector('[data-test-id="catalog-sync-panel"]');
    }

    it('draws the overall progress on the ring', () => {
        const arc: SVGCircleElement = fixture.nativeElement.querySelector(
            '.catalog-sync__ring-arc'
        );
        const circumference = Number(arc.getAttribute('stroke-dasharray'));
        const offset = Number(arc.getAttribute('stroke-dashoffset'));

        expect(offset).toBeCloseTo(circumference / 2);
        expect(trigger().getAttribute('aria-label')).toBe('Catalog sync: 50%');
    });

    it('keeps a visible arc while the total is unknown', () => {
        fixture.componentRef.setInput('view', { ...view, percent: null });
        fixture.detectChanges();
        const arc: SVGCircleElement = fixture.nativeElement.querySelector(
            '.catalog-sync__ring-arc'
        );

        expect(Number(arc.getAttribute('stroke-dashoffset'))).toBeLessThan(
            Number(arc.getAttribute('stroke-dasharray'))
        );
    });

    it('opens a panel with one row per content type', () => {
        expect(panel()).toBeNull();

        trigger().click();
        fixture.detectChanges();

        const rows = Array.from(
            overlay.querySelectorAll<HTMLElement>('.catalog-sync__row')
        );
        expect(rows.map((row) => row.dataset['state'])).toEqual([
            'done',
            'running',
            'queued',
        ]);
        expect(rows[1].textContent).toContain('10 of 20');
        expect(trigger().getAttribute('aria-expanded')).toBe('true');
    });

    it('closes on Escape', () => {
        trigger().click();
        fixture.detectChanges();

        panel()?.dispatchEvent(
            new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })
        );
        fixture.detectChanges();

        expect(panel()).toBeNull();
    });

    it('moves focus into the panel and back to the trigger on close', async () => {
        trigger().focus();
        trigger().click();
        fixture.detectChanges();
        await Promise.resolve();
        expect(document.activeElement).toBe(panel());

        panel()?.dispatchEvent(
            new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })
        );
        fixture.detectChanges();
        expect(document.activeElement).toBe(trigger());
    });

    it('renders no action when the view offers none', () => {
        fixture.componentRef.setInput('view', {
            ...view,
            actionLabel: undefined,
        });
        trigger().click();
        fixture.detectChanges();

        expect(
            overlay.querySelector('[data-test-id="catalog-sync-action"]')
        ).toBeNull();
    });

    it('rests as a sync icon and lists plain counts', () => {
        fixture.componentRef.setInput('view', { ...view, state: 'idle' });
        fixture.detectChanges();

        expect(trigger().querySelector('mat-icon')?.textContent).toBe('sync');
        expect(trigger().querySelector('.catalog-sync__ring')).toBeNull();

        trigger().click();
        fixture.detectChanges();
        expect(overlay.querySelector('.catalog-sync__row-track')).toBeNull();
        expect(overlay.querySelectorAll('.catalog-sync__row')).toHaveLength(3);
    });

    it('shows a check mark once a sync is done and hides an empty status', () => {
        fixture.componentRef.setInput('view', {
            ...view,
            state: 'done',
            status: '',
        });
        fixture.detectChanges();

        expect(trigger().querySelector('mat-icon')?.textContent).toBe(
            'check_circle'
        );
        trigger().click();
        fixture.detectChanges();
        expect(overlay.querySelector('.catalog-sync__status')).toBeNull();
    });

    it('emits the action and disables it on request', () => {
        const requested = jest.fn();
        fixture.componentInstance.actionRequested.subscribe(requested);
        trigger().click();
        fixture.detectChanges();

        overlay
            .querySelector<HTMLButtonElement>(
                '[data-test-id="catalog-sync-action"]'
            )
            ?.click();
        expect(requested).toHaveBeenCalledTimes(1);

        fixture.componentRef.setInput('view', {
            ...view,
            actionDisabled: true,
        });
        fixture.detectChanges();
        expect(
            overlay.querySelector<HTMLButtonElement>(
                '[data-test-id="catalog-sync-action"]'
            )?.disabled
        ).toBe(true);
    });

    it('offers a quieter second action and tells the two apart', () => {
        const requested = jest.fn();
        fixture.componentInstance.actionRequested.subscribe(requested);
        fixture.componentRef.setInput('view', {
            ...view,
            secondaryActionLabel: 'Remove local copy',
        });
        trigger().click();
        fixture.detectChanges();

        overlay
            .querySelector<HTMLButtonElement>(
                '[data-test-id="catalog-sync-secondary-action"]'
            )
            ?.click();
        overlay
            .querySelector<HTMLButtonElement>(
                '[data-test-id="catalog-sync-action"]'
            )
            ?.click();

        expect(requested.mock.calls).toEqual([['secondary'], ['primary']]);
    });
});
