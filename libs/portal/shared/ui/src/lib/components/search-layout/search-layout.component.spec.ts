import { Component, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { TranslateModule, TranslatePipe } from '@ngx-translate/core';
import { MockPipe } from 'ng-mocks';
import { WorkspaceBackNavigationService } from '@iptvnator/portal/shared/data-access';
import { SearchLayoutComponent } from './search-layout.component';

@Component({
    imports: [SearchLayoutComponent],
    template: `
        <app-search-layout
            searchTerm="fixture"
            [isLoading]="loading()"
            [hasError]="failed()"
        >
            <p results-prefix>Portal preview</p>
        </app-search-layout>
    `,
})
class SearchLayoutWithPrefix {
    readonly loading = signal(false);
    readonly failed = signal(false);
}

describe('SearchLayoutComponent', () => {
    let fixture: ComponentFixture<SearchLayoutComponent>;

    beforeEach(async () => {
        await TestBed.configureTestingModule({
            // The search form inside renders the real pipe.
            imports: [
                SearchLayoutComponent,
                SearchLayoutWithPrefix,
                TranslateModule.forRoot(),
            ],
        })
            .overrideComponent(SearchLayoutComponent, {
                remove: { imports: [TranslatePipe] },
                add: {
                    imports: [
                        MockPipe(
                            TranslatePipe,
                            (value: string | null | undefined) => value ?? ''
                        ),
                    ],
                },
            })
            .compileComponents();

        fixture = TestBed.createComponent(SearchLayoutComponent);
    });

    /** The directive emits a scroll-requested load in a task after the scroll's frame. */
    function nextTask(): Promise<void> {
        return new Promise((resolve) => setTimeout(resolve, 0));
    }

    /** Keeps the directive's frame-scheduled fill check out of the scroll tests. */
    function holdFillChecks(): void {
        jest.spyOn(window, 'requestAnimationFrame').mockImplementation(() => 0);
    }

    afterEach(() => {
        jest.restoreAllMocks();
    });

    function renderResultsContainer(): HTMLElement {
        fixture.componentRef.setInput('searchTerm', 'matrix');
        fixture.componentRef.setInput('resultsCount', 1);
        fixture.detectChanges();

        return fixture.debugElement.query(By.css('.results-container'))
            .nativeElement as HTMLElement;
    }

    it.each(['empty', 'loading', 'error'])(
        'shows independent results in the same scroller while local results are %s',
        (state) => {
            const host = TestBed.createComponent(SearchLayoutWithPrefix);
            host.componentInstance.loading.set(state === 'loading');
            host.componentInstance.failed.set(state === 'error');
            host.detectChanges();

            expect(
                host.nativeElement.querySelector('.results-container p')
                    ?.textContent
            ).toBe('Portal preview');
        }
    );

    it('changes the search drawing after a miss and clears it for results', () => {
        holdFillChecks();
        const image = () =>
            fixture.nativeElement
                .querySelector('.standby__mascot-image')
                ?.getAttribute('src');
        fixture.detectChanges();
        expect(image()).toBe('assets/images/mascot/search.webp');
        fixture.componentRef.setInput('searchTerm', 'example');
        fixture.detectChanges();
        expect(image()).toBe('assets/images/mascot/no-results.webp');
        fixture.componentRef.setInput('resultsCount', 1);
        fixture.detectChanges();
        expect(image()).toBeUndefined();
    });

    it('marks the header compact on request', () => {
        const header = () => fixture.nativeElement.querySelector('.header');
        fixture.detectChanges();
        expect(header().classList).not.toContain('header--compact');

        fixture.componentRef.setInput('compactHeader', true);
        fixture.detectChanges();
        expect(header().classList).toContain('header--compact');
    });

    it('words a single result in the singular', () => {
        fixture.componentRef.setInput('searchTerm', 'matrix');
        fixture.componentRef.setInput('resultsCount', 1);
        fixture.detectChanges();
        const count = () =>
            fixture.nativeElement
                .querySelector('.results-count')
                .textContent.trim();

        expect(count()).toBe('PORTALS.SEARCH_VIEW.RESULTS_FOUND_ONE');

        fixture.componentRef.setInput('resultsCount', 2);
        fixture.detectChanges();
        expect(count()).toBe('PORTALS.SEARCH_VIEW.RESULTS_FOUND');
    });

    it('distinguishes a failed search from no matches and offers retry', () => {
        fixture.componentRef.setInput('searchTerm', 'matrix');
        fixture.componentRef.setInput('hasError', true);
        const retry = jest.fn();
        // Subscribe after rendering so a missing retry control also fails.
        fixture.detectChanges();

        const alert = fixture.nativeElement.querySelector('[role="alert"]');
        expect(alert?.textContent).toContain('PORTALS.SEARCH_VIEW.ERROR_TITLE');
        expect(fixture.nativeElement.textContent).not.toContain(
            'PORTALS.EMPTY_LIST_VIEW.NO_SEARCH_RESULTS'
        );
        fixture.componentInstance.retryClick.subscribe(retry);
        alert.querySelector('button').click();
        expect(retry).toHaveBeenCalledTimes(1);

        fixture.componentRef.setInput('isLoading', true);
        fixture.detectChanges();
        expect(
            fixture.nativeElement.querySelector('[role="alert"]')
        ).toBeNull();

        fixture.componentRef.setInput('isLoading', false);
        fixture.componentRef.setInput('hasError', false);
        fixture.detectChanges();
        expect(fixture.nativeElement.textContent).toContain(
            'PORTALS.EMPTY_LIST_VIEW.NO_SEARCH_RESULTS'
        );
    });

    function setScrollMetrics(
        element: HTMLElement,
        scrollTop: number,
        scrollHeight = 1000,
        clientHeight = 120
    ): void {
        Object.defineProperties(element, {
            scrollHeight: {
                configurable: true,
                value: scrollHeight,
            },
            scrollTop: {
                configurable: true,
                value: scrollTop,
            },
            clientHeight: {
                configurable: true,
                value: clientHeight,
            },
        });
    }

    it('offers the header Back only while backAvailable is set and the results show', () => {
        const backNavigation = TestBed.inject(WorkspaceBackNavigationService);
        const emitted: unknown[] = [];
        fixture.componentInstance.backClick.subscribe((value) =>
            emitted.push(value)
        );
        fixture.detectChanges();
        expect(backNavigation.target()).toBeNull();

        fixture.componentRef.setInput('backAvailable', true);
        fixture.detectChanges();
        // The page carries no arrow of its own.
        expect(
            fixture.debugElement.query(By.css('button[aria-label="BACK"]'))
        ).toBeNull();
        expect(backNavigation.goBack()).toBe(true);
        expect(emitted).toHaveLength(1);

        // An inline detail replaces the results and registers its own Back.
        fixture.componentRef.setInput('showDetails', true);
        fixture.detectChanges();
        expect(backNavigation.target()).toBeNull();

        fixture.componentRef.setInput('showDetails', false);
        fixture.detectChanges();
        expect(backNavigation.target()).not.toBeNull();

        fixture.destroy();
        expect(backNavigation.target()).toBeNull();
    });

    it('emits nearEnd when the results container is scrolled near the bottom', async () => {
        holdFillChecks();
        const nearEndSpy = jest.fn();
        fixture.componentInstance.nearEnd.subscribe(nearEndSpy);
        const resultsContainer = renderResultsContainer();

        setScrollMetrics(resultsContainer, 700);

        resultsContainer.dispatchEvent(new Event('scroll'));
        await nextTask();

        expect(nearEndSpy).toHaveBeenCalledTimes(1);
    });

    it('emits nearEnd only when crossing into the bottom threshold', async () => {
        holdFillChecks();
        const nearEndSpy = jest.fn();
        fixture.componentInstance.nearEnd.subscribe(nearEndSpy);
        const resultsContainer = renderResultsContainer();

        setScrollMetrics(resultsContainer, 500);
        resultsContainer.dispatchEvent(new Event('scroll'));
        await nextTask();
        expect(nearEndSpy).not.toHaveBeenCalled();

        setScrollMetrics(resultsContainer, 700);
        resultsContainer.dispatchEvent(new Event('scroll'));
        await nextTask();
        expect(nearEndSpy).toHaveBeenCalledTimes(1);

        setScrollMetrics(resultsContainer, 710);
        resultsContainer.dispatchEvent(new Event('scroll'));
        await nextTask();
        expect(nearEndSpy).toHaveBeenCalledTimes(1);

        setScrollMetrics(resultsContainer, 500);
        resultsContainer.dispatchEvent(new Event('scroll'));
        setScrollMetrics(resultsContainer, 760);
        resultsContainer.dispatchEvent(new Event('scroll'));
        await nextTask();
        expect(nearEndSpy).toHaveBeenCalledTimes(2);
    });

    it('fires nearEnd at the distance the consumer asks for', async () => {
        holdFillChecks();
        const nearEndSpy = jest.fn();
        fixture.componentInstance.nearEnd.subscribe(nearEndSpy);
        fixture.componentRef.setInput('nearEndThresholdPx', 640);
        const resultsContainer = renderResultsContainer();

        setScrollMetrics(resultsContainer, 200); // 680 px below: outside
        resultsContainer.dispatchEvent(new Event('scroll'));
        await nextTask();
        expect(nearEndSpy).not.toHaveBeenCalled();

        setScrollMetrics(resultsContainer, 300); // 580 px below: two poster rows ahead
        resultsContainer.dispatchEvent(new Event('scroll'));
        await nextTask();
        expect(nearEndSpy).toHaveBeenCalledTimes(1);
    });

    it('resets the near-end latch when the reset identity changes without a new term', async () => {
        holdFillChecks();
        // Regression: a filter-only search transition replaces the result set
        // while the term stays the same; the latch must not survive it.
        const nearEndSpy = jest.fn();
        fixture.componentInstance.nearEnd.subscribe(nearEndSpy);
        const resultsContainer = renderResultsContainer();

        setScrollMetrics(resultsContainer, 700);
        resultsContainer.dispatchEvent(new Event('scroll'));
        await nextTask();
        expect(nearEndSpy).toHaveBeenCalledTimes(1);

        fixture.componentRef.setInput('nearEndResetKey', 'matrix|movie-only');
        fixture.detectChanges();

        // Still inside the threshold — a stale latch would swallow this.
        resultsContainer.dispatchEvent(new Event('scroll'));
        await nextTask();
        expect(nearEndSpy).toHaveBeenCalledTimes(2);
    });

    it('exposes scroll save/restore for the results container', () => {
        const resultsContainer = renderResultsContainer();
        Object.defineProperty(resultsContainer, 'scrollTop', {
            configurable: true,
            writable: true,
            value: 640,
        });
        const scrollTo = jest.fn(
            (options: { top: number }) =>
                ((
                    resultsContainer as unknown as { scrollTop: number }
                ).scrollTop = options.top)
        );
        Object.defineProperty(resultsContainer, 'scrollTo', {
            configurable: true,
            value: scrollTo,
        });

        expect(fixture.componentInstance.getResultsScrollTop()).toBe(640);

        fixture.componentInstance.restoreResultsScrollTop(120);
        expect(scrollTo).toHaveBeenCalledWith({ top: 120 });
        expect(fixture.componentInstance.getResultsScrollTop()).toBe(120);
    });

    it('does not emit nearEnd when the consumer reports no more results', () => {
        const nearEndSpy = jest.fn();
        fixture.componentInstance.nearEnd.subscribe(nearEndSpy);
        fixture.componentRef.setInput('nearEndHasMore', false);
        const resultsContainer = renderResultsContainer();

        setScrollMetrics(resultsContainer, 500);
        resultsContainer.dispatchEvent(new Event('scroll'));
        setScrollMetrics(resultsContainer, 700);
        resultsContainer.dispatchEvent(new Event('scroll'));

        expect(nearEndSpy).not.toHaveBeenCalled();
    });

    it('re-measures when the rendered window grows while the total stays constant', () => {
        // Regression (bots, round 2): binding the constant result-set total to
        // the directive left no tracked input changing after the consumer
        // revealed a chunk, so the auto-fill stopped after one expansion.
        const rafCallbacks: FrameRequestCallback[] = [];
        jest.spyOn(window, 'requestAnimationFrame').mockImplementation(
            (callback: FrameRequestCallback) => {
                rafCallbacks.push(callback);
                return rafCallbacks.length;
            }
        );
        jest.spyOn(window, 'cancelAnimationFrame').mockImplementation(
            () => undefined
        );

        try {
            const nearEndSpy = jest.fn();
            fixture.componentInstance.nearEnd.subscribe(nearEndSpy);
            fixture.componentRef.setInput('searchTerm', 'matrix');
            fixture.componentRef.setInput('resultsCount', 130);
            fixture.componentRef.setInput('nearEndRenderedCount', 60);
            fixture.detectChanges();

            const flush = () => {
                while (rafCallbacks.length) {
                    const callback = rafCallbacks.shift();
                    callback?.(0);
                }
            };

            flush();
            expect(nearEndSpy).toHaveBeenCalledTimes(1);

            // The consumer reveals the next chunk; the total does not change,
            // but the rendered count must schedule another overflow check.
            fixture.componentRef.setInput('nearEndRenderedCount', 120);
            fixture.detectChanges();
            flush();
            expect(nearEndSpy).toHaveBeenCalledTimes(2);
        } finally {
            jest.restoreAllMocks();
        }
    });

    it('auto-fills via nearEnd when the rendered results do not overflow', () => {
        // Regression: a result window larger than the viewport-visible chunk
        // must not stall when the rendered cards never create a scrollbar —
        // the overflow check has to reveal further chunks without any scroll.
        const rafCallbacks: FrameRequestCallback[] = [];
        jest.spyOn(window, 'requestAnimationFrame').mockImplementation(
            (callback: FrameRequestCallback) => {
                rafCallbacks.push(callback);
                return rafCallbacks.length;
            }
        );
        jest.spyOn(window, 'cancelAnimationFrame').mockImplementation(
            () => undefined
        );

        try {
            const nearEndSpy = jest.fn();
            fixture.componentInstance.nearEnd.subscribe(nearEndSpy);
            renderResultsContainer();

            // JSDOM default geometry (all zeros) models a non-overflowing
            // container; flushing the scheduled overflow check must emit.
            while (rafCallbacks.length) {
                const callback = rafCallbacks.shift();
                callback?.(0);
            }

            expect(nearEndSpy).toHaveBeenCalled();
        } finally {
            jest.restoreAllMocks();
        }
    });
});
