import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { UnifiedCollectionItem } from '@iptvnator/portal/shared/util';
import { SettingsStore } from '@iptvnator/services';
import { TranslateModule } from '@ngx-translate/core';
import { ContentCardComponent } from '../content-card/content-card.component';
import { WatchedHistoryComponent } from './watched-history.component';

const movie: UnifiedCollectionItem = {
    uid: 'xtream::fixture::movie:1',
    name: 'Café fixture',
    sourceType: 'xtream',
    contentType: 'movie',
    xtreamId: 1,
    playlistId: 'fixture',
    playlistName: 'Fixture source',
};
const series: UnifiedCollectionItem = {
    ...movie,
    uid: 'stalker::fixture::2',
    name: 'Fixture series',
    sourceType: 'stalker',
    stalkerId: '2',
    stalkerItem: { id: 2, is_series: 1 },
};

describe('Watched history presentation', () => {
    let fixture: ComponentFixture<WatchedHistoryComponent>;
    const selected = jest.fn();
    const loadMore = jest.fn();
    const root = (): HTMLElement => fixture.nativeElement;
    const cards = () =>
        fixture.debugElement.queryAll(By.directive(ContentCardComponent));
    const render = (inputs: Record<string, unknown> = {}) => {
        for (const [key, value] of Object.entries(inputs))
            fixture.componentRef.setInput(key, value);
        fixture.detectChanges();
    };

    beforeEach(() => {
        jest.clearAllMocks();
        TestBed.configureTestingModule({
            imports: [WatchedHistoryComponent, TranslateModule.forRoot()],
            providers: [
                {
                    provide: SettingsStore,
                    useValue: { showCoverTitles: signal(false) },
                },
            ],
        });
        fixture = TestBed.createComponent(WatchedHistoryComponent);
        fixture.componentInstance.itemSelected.subscribe(selected);
        fixture.componentInstance.loadMoreRequested.subscribe(loadMore);
        fixture.componentRef.setInput('items', [movie, series]);
    });

    it('shows completed movies and Stalker series together and opens the selected item', () => {
        render();
        expect(cards().map((card) => card.componentInstance.type())).toEqual([
            'movie',
            'series',
        ]);
        expect(cards().every((card) => !card.componentInstance.compact())).toBe(
            true
        );
        (
            cards()[1].nativeElement.querySelector(
                '[role="button"]'
            ) as HTMLElement
        ).click();
        expect(selected).toHaveBeenCalledWith(series);
        expect(
            root().querySelector(
                '[data-testid="workspace-recent-watched-rail"]'
            )
        ).toBeNull();
        expect(root().querySelector('header')).toBeNull();
    });

    it('filters the full list by folded title, updates after search changes and opens the selected card', () => {
        render({
            searchTerm: '  CAFÉ  ',
        });
        expect(cards().map((card) => card.componentInstance.title())).toEqual([
            movie.name,
        ]);
        expect(cards()[0].componentInstance.compact()).toBe(false);
        (
            cards()[0].nativeElement.querySelector(
                '[role="button"]'
            ) as HTMLElement
        ).click();
        expect(selected).toHaveBeenCalledWith(movie);
        render({ searchTerm: 'series' });
        expect(cards().map((card) => card.componentInstance.title())).toEqual([
            series.name,
        ]);
        render({ searchTerm: ' ' });
        expect(cards()).toHaveLength(2);
    });

    it('distinguishes empty history and an unsuccessful search', () => {
        render({ items: [] });
        expect(root().textContent).toContain(
            'WORKSPACE.GLOBAL_RECENT.NO_WATCHED_ITEMS'
        );
        render({ items: [movie], searchTerm: 'unmatched fixture' });
        expect(cards()).toHaveLength(0);
        expect(root().textContent).toContain(
            'WORKSPACE.GLOBAL_FAVORITES.NO_RESULTS'
        );
        expect(root().textContent).not.toContain(
            'WORKSPACE.GLOBAL_RECENT.NO_WATCHED_ITEMS'
        );
    });

    it('announces loading, hides premature empty feedback and prevents duplicate page requests', () => {
        render({ items: [], loading: true, hasMore: true });
        expect(root().getAttribute('aria-busy')).toBe('true');
        expect(root().querySelector('app-state-view')).toBeNull();
        expect(root().querySelector('mat-spinner')).not.toBeNull();
        const button = root().querySelector<HTMLButtonElement>(
            '[data-testid="workspace-recent-watched-more"]'
        );
        expect(button?.disabled).toBe(true);
        button?.click();
        expect(loadMore).not.toHaveBeenCalled();
        render({ loading: false, items: [movie] });
        expect(root().getAttribute('aria-busy')).toBe('false');
        expect(root().querySelector('mat-spinner')).toBeNull();
        button?.click();
        expect(loadMore).toHaveBeenCalledTimes(1);
        render({ hasMore: false });
        expect(
            root().querySelector(
                '[data-testid="workspace-recent-watched-more"]'
            )
        ).toBeNull();
    });
});
