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
        const requested = vi.fn();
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
        const requested = vi.fn();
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

    describe('syncs of other sources', () => {
        const withJobs: CatalogSyncView = {
            state: 'idle',
            title: 'Demo Portal',
            status: 'Synced: today',
            ariaLabel: 'Catalog sync',
            percent: 100,
            rows: [],
            jobsTitle: 'Other sources',
            stopAllLabel: 'Stop all',
            activity: { state: 'syncing', percent: 25, count: 2 },
            jobs: [
                {
                    id: 'portal-2',
                    title: 'Second Portal',
                    tag: 'Stalker',
                    state: 'running',
                    percent: 25,
                    detail: 'Movies · 25 of 100',
                    stopLabel: 'Stop sync: Second Portal',
                },
                {
                    id: 'portal-3',
                    title: 'Third Portal',
                    tag: 'Stalker',
                    state: 'done',
                    percent: 100,
                    detail: 'Local copy saved',
                },
            ],
        };

        function job(id: string): HTMLElement | null {
            return overlay.querySelector(
                `[data-test-id="catalog-sync-job-${id}"]`
            );
        }

        beforeEach(() => {
            fixture.componentRef.setInput('view', withJobs);
            fixture.detectChanges();
        });

        it('draws their progress and count on a resting button', () => {
            expect(
                trigger().querySelector('.catalog-sync__ring')
            ).not.toBeNull();
            expect(
                trigger().querySelector('[data-test-id="catalog-sync-badge"]')
                    ?.textContent
            ).toBe('2');
        });

        it('shows no badge for a single sync and a check once all ended', () => {
            fixture.componentRef.setInput('view', {
                ...withJobs,
                activity: { state: 'done', percent: null, count: 0 },
            });
            fixture.detectChanges();

            expect(
                trigger().querySelector('[data-test-id="catalog-sync-badge"]')
            ).toBeNull();
            expect(trigger().textContent).toContain('check_circle');
        });

        it('lists one line per source under its own heading', () => {
            trigger().click();
            fixture.detectChanges();

            expect(
                overlay.querySelector('.catalog-sync__section')?.textContent
            ).toContain('Other sources');
            expect(job('portal-2')?.textContent).toContain('Second Portal');
            expect(job('portal-2')?.textContent).toContain(
                'Movies · 25 of 100'
            );
            expect(job('portal-2')?.textContent).toContain('25%');
            // Nothing is left to stop once a copy has ended.
            expect(
                job('portal-3')?.querySelector('.catalog-sync__job-stop')
            ).toBeNull();
            expect(overlay.querySelector('.catalog-sync__rows')).toBeNull();
        });

        it('stops one source, or all of them', () => {
            const requested = vi.fn();
            fixture.componentInstance.actionRequested.subscribe(requested);
            trigger().click();
            fixture.detectChanges();

            job('portal-2')
                ?.querySelector<HTMLButtonElement>('.catalog-sync__job-stop')
                ?.click();
            overlay
                .querySelector<HTMLButtonElement>(
                    '[data-test-id="catalog-sync-stop-all"]'
                )
                ?.click();

            expect(requested.mock.calls).toEqual([
                [{ job: 'portal-2', do: 'stop' }],
                ['stop-all'],
            ]);
            expect(panel()).not.toBeNull();
        });

        it('closes and opens the source on a click on its name', () => {
            const requested = vi.fn();
            fixture.componentInstance.actionRequested.subscribe(requested);
            trigger().click();
            fixture.detectChanges();

            job('portal-3')
                ?.querySelector<HTMLButtonElement>('.catalog-sync__job-title')
                ?.click();
            fixture.detectChanges();

            expect(panel()).toBeNull();
            expect(requested.mock.calls).toEqual([
                ['seen'],
                [{ job: 'portal-3', do: 'open' }],
            ]);
        });
    });

    it('closes on a click outside, also over the window drag region', () => {
        const requested = vi.fn();
        fixture.componentInstance.actionRequested.subscribe(requested);
        trigger().click();
        fixture.detectChanges();

        const backdrop = overlay.querySelector<HTMLElement>(
            '.cdk-overlay-backdrop'
        );
        // The global rule on this class keeps the backdrop clickable there.
        expect(backdrop?.classList).toContain('catalog-sync-backdrop');
        backdrop?.click();
        fixture.detectChanges();

        expect(panel()).toBeNull();
        expect(requested).toHaveBeenCalledWith('seen');
    });

    describe('checks of a resting source', () => {
        const resting: CatalogSyncView = {
            ...view,
            state: 'idle',
            rows: [{ ...view.rows[0], state: 'done', delta: '+14' }],
            result: {
                tone: 'new',
                text: 'New titles: 14',
                actionLabel: 'Show new',
                dismissLabel: 'Close',
            },
            schedule: {
                label: 'Check for new titles',
                hint: 'Checks while the app is open.',
                value: '1',
                options: [
                    { value: '0', label: 'Manually' },
                    { value: '1', label: 'Every day' },
                ],
            },
        };

        it('reports the last check and what it added to each row', () => {
            fixture.componentRef.setInput('view', resting);
            trigger().click();
            fixture.detectChanges();

            const result = overlay.querySelector(
                '[data-test-id="catalog-sync-result"]'
            );
            expect(result?.getAttribute('data-tone')).toBe('new');
            expect(result?.textContent).toContain('New titles: 14');
            expect(
                overlay.querySelector('.catalog-sync__row-delta')?.textContent
            ).toContain('+14');
        });

        it('closes and asks for the new titles', () => {
            const requested = vi.fn();
            fixture.componentInstance.actionRequested.subscribe(requested);
            fixture.componentRef.setInput('view', resting);
            trigger().click();
            fixture.detectChanges();

            overlay
                .querySelector<HTMLButtonElement>(
                    '[data-test-id="catalog-sync-show-new"]'
                )
                ?.click();
            fixture.detectChanges();

            expect(panel()).toBeNull();
            expect(requested.mock.calls).toEqual([['seen'], ['show-new']]);
        });

        it('closes the report from its corner', () => {
            const requested = vi.fn();
            fixture.componentInstance.actionRequested.subscribe(requested);
            fixture.componentRef.setInput('view', resting);
            trigger().click();
            fixture.detectChanges();

            const dismiss = overlay.querySelector<HTMLButtonElement>(
                '[data-test-id="catalog-sync-result-dismiss"]'
            );
            expect(dismiss?.getAttribute('aria-label')).toBe('Close');
            dismiss?.focus();
            dismiss?.click();

            expect(requested.mock.calls).toEqual([['dismiss-result']]);
            // The button leaves with the report; focus stays in the panel.
            expect(document.activeElement).toBe(panel());
        });

        it('offers the interval and reports the choice at once', () => {
            const requested = vi.fn();
            fixture.componentInstance.actionRequested.subscribe(requested);
            fixture.componentRef.setInput('view', resting);
            trigger().click();
            fixture.detectChanges();

            const picker = overlay.querySelector<HTMLButtonElement>(
                '[data-test-id="catalog-sync-schedule"]'
            );
            expect(picker?.textContent).toContain('Every day');
            expect(picker?.getAttribute('aria-labelledby')).toContain(
                'catalog-sync-schedule-label'
            );
            picker?.click();
            fixture.detectChanges();

            const manual = overlay.querySelector<HTMLButtonElement>(
                '[data-test-id="catalog-sync-schedule-0"]'
            );
            expect(
                overlay
                    .querySelector('[data-test-id="catalog-sync-schedule-1"]')
                    ?.getAttribute('aria-checked')
            ).toBe('true');
            manual?.click();

            expect(requested).toHaveBeenCalledWith({ schedule: '0' });
        });

        it('puts a dot on the button for a check that failed unseen', () => {
            const dot = () =>
                fixture.nativeElement.querySelector(
                    '[data-test-id="catalog-sync-attention"]'
                );
            expect(dot()).toBeNull();

            fixture.componentRef.setInput('view', {
                ...resting,
                attention: true,
            });
            fixture.detectChanges();

            expect(dot()).not.toBeNull();
        });
    });
});
