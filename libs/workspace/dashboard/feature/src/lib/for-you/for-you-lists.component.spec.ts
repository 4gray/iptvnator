import { TestBed } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import {
    TmdbApiService,
    TmdbRuntimeService,
} from '@iptvnator/shared/tmdb-runtime';
import { ForYouListsService } from '@iptvnator/workspace/dashboard/data-access';
import { ForYouListsComponent } from './for-you-lists.component';

describe('ForYouListsComponent', () => {
    let searchMulti: jest.Mock;

    function render() {
        TestBed.configureTestingModule({
            imports: [ForYouListsComponent, TranslateModule.forRoot()],
            providers: [
                { provide: TmdbApiService, useValue: { searchMulti } },
                {
                    provide: TmdbRuntimeService,
                    useValue: { language: () => 'en', apiKey: () => 'key' },
                },
            ],
        });
        const fixture = TestBed.createComponent(ForYouListsComponent);
        fixture.detectChanges();
        return fixture;
    }

    beforeEach(() => {
        jest.useFakeTimers();
        localStorage.clear();
        searchMulti = jest.fn(async () => [
            { id: 900301, media_type: 'movie', title: 'Glass Harbour' },
            { id: 900302, media_type: 'tv', name: 'Paper Lanterns' },
        ]);
    });

    afterEach(() => {
        jest.useRealTimers();
        TestBed.resetTestingModule();
    });

    it('offers the search only inside a list', () => {
        const fixture = render();
        const element: HTMLElement = fixture.nativeElement;
        expect(
            element.querySelector('[data-test-id="for-you-search"]')
        ).toBeNull();

        fixture.componentInstance.create();
        fixture.detectChanges();
        expect(
            element.querySelector('[data-test-id="for-you-search"]')
        ).not.toBeNull();
        expect(TestBed.inject(ForYouListsService).activeList()?.name).toBe(
            'FOR_YOU.LIST_DEFAULT_NAME'
        );
    });

    it('searches after a pause and adds a found title once', async () => {
        const fixture = render();
        const component = fixture.componentInstance;
        component.create();
        component.setQuery('gl');
        component.setQuery('glass');
        expect(searchMulti).not.toHaveBeenCalled();

        await jest.advanceTimersByTimeAsync(300);
        expect(searchMulti).toHaveBeenCalledTimes(1);
        expect(component.results().map((pick) => pick.title)).toEqual([
            'Glass Harbour',
            'Paper Lanterns',
        ]);

        component.add(component.results()[0]);
        expect(component.query()).toBe('');
        expect(component.results()).toEqual([]);
        expect(component.active()?.titles.map((pick) => pick.tmdbId)).toEqual([
            900301,
        ]);
    });

    it('clears the results when the query gets too short', async () => {
        const fixture = render();
        const component = fixture.componentInstance;
        component.create();
        component.setQuery('glass');
        await jest.advanceTimersByTimeAsync(300);
        component.setQuery('g');
        expect(component.results()).toEqual([]);
        expect(component.searching()).toBe(false);
    });

    it('asks for the name once, then hides the field', () => {
        const fixture = render();
        const component = fixture.componentInstance;
        const element: HTMLElement = fixture.nativeElement;
        const field = () =>
            element.querySelector('[data-test-id="for-you-list-name"]');

        component.create();
        fixture.detectChanges();
        expect(field()).not.toBeNull();

        component.draftName.set('  Friday evening ');
        component.saveName();
        fixture.detectChanges();
        expect(field()).toBeNull();
        expect(component.active()?.name).toBe('Friday evening');

        // An emptied field keeps the name the list had.
        component.startRename();
        component.draftName.set('   ');
        component.saveName();
        expect(component.active()?.name).toBe('Friday evening');
    });
});
