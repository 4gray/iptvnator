import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { provideRouter, Router } from '@angular/router';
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
    const seeAll = jest.fn();
    const loadMore = jest.fn();
    const root = (): HTMLElement => fixture.nativeElement;
    const cards = () =>
        fixture.debugElement.queryAll(By.directive(ContentCardComponent));
    const render = (inputs: Record<string, unknown> = {}) => {
        for (const [key, value] of Object.entries(inputs))
            fixture.componentRef.setInput(key, value);
        fixture.detectChanges();
    };

    const resizeDescriptor = Object.getOwnPropertyDescriptor(
        globalThis,
        'ResizeObserver'
    );
    beforeAll(() =>
        Object.defineProperty(globalThis, 'ResizeObserver', {
            configurable: true,
            value: jest.fn(() => ({
                observe: jest.fn(),
                disconnect: jest.fn(),
            })),
        })
    );
    afterAll(() => {
        if (resizeDescriptor)
            Object.defineProperty(
                globalThis,
                'ResizeObserver',
                resizeDescriptor
            );
        else Reflect.deleteProperty(globalThis, 'ResizeObserver');
    });

    beforeEach(() => {
        jest.clearAllMocks();
        TestBed.configureTestingModule({
            imports: [WatchedHistoryComponent, TranslateModule.forRoot()],
            providers: [
                provideRouter([]),
                {
                    provide: SettingsStore,
                    useValue: { showCoverTitles: signal(false) },
                },
            ],
        });
        jest.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(
            true
        );
        fixture = TestBed.createComponent(WatchedHistoryComponent);
        fixture.componentInstance.itemSelected.subscribe(selected);
        fixture.componentInstance.seeAllActivated.subscribe(seeAll);
        fixture.componentInstance.loadMoreRequested.subscribe(loadMore);
        fixture.componentRef.setInput('items', [movie, series]);
    });

    it('shows completed movie and Stalker series cards in the compact rail and selects the original item', () => {
        render({ seeAllQueryParams: { view: 'watched', scope: 'playlist' } });
        expect(
            root().querySelector(
                '[data-testid="workspace-recent-watched-rail"]'
            )
        ).not.toBeNull();
        expect(cards().map((card) => card.componentInstance.type())).toEqual([
            'movie',
            'series',
        ]);
        expect(cards().every((card) => card.componentInstance.compact())).toBe(
            true
        );
        (
            cards()[1].nativeElement.querySelector(
                '[role="button"]'
            ) as HTMLElement
        ).click();
        expect(selected).toHaveBeenCalledWith(series);
        const link = root().querySelector<HTMLAnchorElement>('.rail__see-all');
        expect(link?.getAttribute('href')).toBe(
            '/workspace/global-recent?view=watched&scope=playlist'
        );
        link?.click();
        expect(seeAll).toHaveBeenCalledTimes(1);
    });

    it('filters the full list by folded title, updates after search changes and opens the selected card', () => {
        render({
            expanded: true,
            searchTerm: '  CAFÉ  ',
            scopeLabel: 'Fixture source',
        });
        expect(root().querySelector('.watched-header')?.textContent).toContain(
            'Fixture source'
        );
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
        render({ expanded: true, items: [] });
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
        render({ expanded: true, items: [], loading: true, hasMore: true });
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

    it('keeps See all available when the preview budget finds no completed titles', () => {
        render({ items: [], hasMore: true, loading: true });
        expect(root().querySelector('.watched-fallback')).toBeNull();
        render({
            loading: false,
            seeAllQueryParams: { view: 'watched', scope: 'all' },
        });
        const link =
            root().querySelector<HTMLAnchorElement>('.watched-fallback');
        expect(link?.getAttribute('href')).toBe(
            '/workspace/global-recent?view=watched&scope=all'
        );
        link?.click();
        expect(seeAll).toHaveBeenCalledTimes(1);
        render({ hasMore: false });
        expect(root().querySelector('a')).toBeNull();
    });

    it.each([
        { button: 1 },
        { ctrlKey: true },
        { metaKey: true },
        { shiftKey: true },
        { altKey: true },
    ])(
        'preserves browser link gestures without committing collection navigation (%j)',
        (gesture) => {
            render();
            root()
                .querySelector('.rail__see-all')
                ?.dispatchEvent(
                    new MouseEvent('click', {
                        bubbles: true,
                        cancelable: true,
                        ...gesture,
                    })
                );
            expect(seeAll).not.toHaveBeenCalled();
        }
    );
});
