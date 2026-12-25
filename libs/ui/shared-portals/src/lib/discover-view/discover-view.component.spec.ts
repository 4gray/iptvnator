import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { TranslateModule } from '@ngx-translate/core';
import { WorkspaceBackNavigationService } from '@iptvnator/portal/shared/data-access/workspace-back';
import { DiscoverViewComponent } from './discover-view.component';

describe('DiscoverViewComponent', () => {
    it('offers its Back in the workspace header instead of its own arrow', () => {
        TestBed.configureTestingModule({
            imports: [DiscoverViewComponent, TranslateModule.forRoot()],
        });
        const fixture = TestBed.createComponent(DiscoverViewComponent);
        fixture.componentRef.setInput('facets', {
            type: 'movie',
            genreId: 18,
            genreLabel: 'Drama',
            year: null,
            countryCode: null,
            countryLabel: null,
        });
        const backClicked = vi.fn();
        fixture.componentInstance.backClicked.subscribe(backClicked);
        fixture.detectChanges();
        const backNavigation = TestBed.inject(WorkspaceBackNavigationService);

        expect(
            (fixture.nativeElement as HTMLElement).querySelector(
                '.discover-view > button'
            )
        ).toBeNull();
        expect(backNavigation.target()?.escapeShortcut()).toBe(false);
        backNavigation.goBack();
        expect(backClicked).toHaveBeenCalledTimes(1);

        fixture.destroy();
        expect(backNavigation.target()).toBeNull();
    });

    function render(inputs: Record<string, unknown>) {
        TestBed.configureTestingModule({
            imports: [DiscoverViewComponent, TranslateModule.forRoot()],
            providers: [provideRouter([])],
        });
        const fixture = TestBed.createComponent(DiscoverViewComponent);
        fixture.componentRef.setInput('facets', {
            type: 'movie',
            genreId: 18,
            genreLabel: 'Drama',
            year: null,
            countryCode: null,
            countryLabel: null,
        });
        for (const [name, value] of Object.entries(inputs)) {
            fixture.componentRef.setInput(name, value);
        }
        fixture.detectChanges();
        return fixture;
    }

    it('explains that TMDB is off and opens its settings', () => {
        const fixture = render({ tmdbEnabled: false, isLoading: true });
        const root = fixture.nativeElement as HTMLElement;
        const navigate = vi
            .spyOn(TestBed.inject(Router), 'navigate')
            .mockResolvedValue(true);
        const notice = root.querySelector('[data-test-id="discover-disabled"]');

        expect(notice?.textContent).toContain('XTREAM.DISCOVER_DISABLED');
        (notice?.querySelector('button') as HTMLButtonElement).click();

        expect(navigate).toHaveBeenCalledWith(['/workspace/settings', 'tmdb']);
        expect(root.querySelector('mat-spinner')).toBeNull();
        expect(root.querySelector('app-title-results')).toBeNull();
    });

    it('offers Retry when the TMDB request failed', () => {
        const fixture = render({ loadFailed: true });
        const root = fixture.nativeElement as HTMLElement;
        const retried = vi.fn();
        fixture.componentInstance.retryRequested.subscribe(retried);

        const notice = root.querySelector('[data-test-id="discover-error"]');
        expect(notice?.textContent).toContain('XTREAM.DISCOVER_ERROR');
        expect(notice?.querySelector('[role="alert"]')).not.toBeNull();
        (notice?.querySelector('button') as HTMLButtonElement).click();

        expect(retried).toHaveBeenCalledTimes(1);
        expect(root.querySelector('app-title-results')).toBeNull();
    });
});
