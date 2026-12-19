import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import { WorkspaceBackNavigationService } from '@iptvnator/portal/shared/data-access';
import type {
    ExploreGraph,
    ExploreLibraryMatch,
    ExploreNode,
} from '@iptvnator/shared/tmdb-runtime';
import { ExplorePanelComponent } from './explore-panel.component';
import {
    EXPLORE_SEARCH_DEBOUNCE_MS,
    ExploreSearchComponent,
} from './explore-search.component';
import { ExploreStartComponent } from './explore-start.component';
import { ExploreViewComponent } from './explore-view.component';

// Synthetic titles, people and sources only.
const node = (key: string, title: string, year: number | null = null) => {
    const [kind, id] = key.split(':');
    return {
        key,
        kind,
        tmdbId: Number(id),
        title,
        year,
        imageUrl: null,
    } as ExploreNode;
};

const match = (playlistName: string): ExploreLibraryMatch => ({
    sourceType: 'stalker',
    playlistId: 'p1',
    playlistName,
    catalog: null,
    knownUid: 'uid-1',
});

const movieGraph: ExploreGraph = {
    centre: { ...node('movie:10', 'Northern Route', 2019), overview: '' },
    links: [
        { relation: 'cast', node: node('person:1', 'Anna Vell') },
        { relation: 'similar', node: node('movie:20', 'Quiet Harbour', 2021) },
        { relation: 'similar', node: node('tv:21', 'Polar Station', 2022) },
    ],
};

const personGraph: ExploreGraph = {
    centre: { ...node('person:1', 'Anna Vell'), overview: '' },
    links: [{ relation: 'acted-in', node: node('movie:10', 'Northern Route') }],
    filmography: [
        { relation: 'acted-in', node: node('tv:21', 'Polar Station', 2022) },
        { relation: 'directed', node: node('movie:20', 'Quiet Harbour', 2021) },
        {
            relation: 'acted-in',
            node: node('movie:10', 'Northern Route', 2019),
        },
    ],
};

function query<T extends HTMLElement>(
    fixture: ComponentFixture<unknown>,
    testId: string
): T | null {
    return (fixture.nativeElement as HTMLElement).querySelector<T>(
        `[data-test-id="${testId}"]`
    );
}

function texts(fixture: ComponentFixture<unknown>, selector: string) {
    return [
        ...(fixture.nativeElement as HTMLElement).querySelectorAll(selector),
    ].map((element) => element.textContent?.trim());
}

beforeEach(() =>
    TestBed.configureTestingModule({ imports: [TranslateModule.forRoot()] })
);

describe('ExplorePanelComponent', () => {
    function setup(graph: ExploreGraph, inputs: Record<string, unknown> = {}) {
        const fixture = TestBed.createComponent(ExplorePanelComponent);
        fixture.componentRef.setInput('graph', graph);
        for (const [name, value] of Object.entries(inputs))
            fixture.componentRef.setInput(name, value);
        fixture.detectChanges();
        return fixture;
    }

    it('splits a filmography into what the library has, with Play, and the rest', () => {
        const fixture = setup(personGraph, {
            canMatchLibrary: true,
            availability: new Map([['movie:20', match('Harbour Portal')]]),
        });
        const opened = jest.fn();
        fixture.componentInstance.matchOpened.subscribe(opened);

        expect(
            texts(fixture, '[data-test-id="explore-group-library"] .row__title')
        ).toEqual(['Quiet Harbour']);
        expect(
            texts(fixture, '[data-test-id="explore-group-other"] .row__title')
        ).toEqual(['Polar Station', 'Northern Route']);
        expect(query(fixture, 'explore-play-tv:21')).toBeNull();

        query<HTMLButtonElement>(fixture, 'explore-play-movie:20')?.click();
        expect(opened).toHaveBeenCalledWith(match('Harbour Portal'));
    });

    it('lists one filmography where the library cannot be matched', () => {
        const fixture = setup(personGraph);
        expect(
            texts(
                fixture,
                '[data-test-id="explore-group-filmography"] .row__title'
            )
        ).toHaveLength(3);
        expect(query(fixture, 'explore-filter-library')).toBeNull();
        // A person's links are titles: no People chip.
        expect(query(fixture, 'explore-filter-person')).toBeNull();
    });

    it('offers Play for a centre the library has', () => {
        const fixture = setup(movieGraph, {
            canMatchLibrary: true,
            availability: new Map([['movie:10', match('Harbour Portal')]]),
        });
        const opened = jest.fn();
        fixture.componentInstance.matchOpened.subscribe(opened);
        query<HTMLButtonElement>(fixture, 'explore-open-centre')?.click();
        expect(opened).toHaveBeenCalledTimes(1);
        expect(texts(fixture, '.panel__group h3')).toHaveLength(2);
    });

    it('reports filter changes and explains an empty result', () => {
        const fixture = setup(
            { ...movieGraph, links: [] },
            { canMatchLibrary: true, filter: { scope: 'library', kind: 'all' } }
        );
        const changed = jest.fn();
        fixture.componentInstance.filterChanged.subscribe(changed);

        expect(
            query(fixture, 'explore-filter-library')?.getAttribute(
                'aria-pressed'
            )
        ).toBe('true');
        expect(
            (fixture.nativeElement as HTMLElement).querySelector(
                'app-state-view'
            )
        ).not.toBeNull();

        query<HTMLButtonElement>(fixture, 'explore-filter-tv')?.click();
        expect(changed).toHaveBeenLastCalledWith({
            scope: 'library',
            kind: 'tv',
        });
        query<HTMLButtonElement>(fixture, 'explore-filter-all')?.click();
        expect(changed).toHaveBeenLastCalledWith({ scope: 'all', kind: 'all' });
    });
});

describe('ExploreStartComponent', () => {
    it('lists watched titles before trending and points at missing setup', () => {
        const fixture = TestBed.createComponent(ExploreStartComponent);
        const point = {
            key: 'uid-1',
            kind: 'movie' as const,
            title: 'Northern Route',
            year: 2019,
            imageUrl: null,
            sourceName: 'Harbour Portal',
        };
        fixture.componentRef.setInput('startPoints', [point]);
        fixture.componentRef.setInput('seeds', [
            node('movie:20', 'Quiet Harbour'),
        ]);
        fixture.componentRef.setInput('setupMissing', 2);
        fixture.detectChanges();
        const started = jest.fn();
        const setup = jest.fn();
        fixture.componentInstance.startPointSelected.subscribe(started);
        fixture.componentInstance.setupRequested.subscribe(setup);

        expect(texts(fixture, '.card__title')).toEqual([
            'Northern Route',
            'Quiet Harbour',
        ]);
        query<HTMLButtonElement>(fixture, 'explore-history-uid-1')?.click();
        expect(started).toHaveBeenCalledWith(point);
        query(fixture, 'explore-setup')?.querySelector('button')?.click();
        expect(setup).toHaveBeenCalledTimes(1);

        fixture.componentRef.setInput('startPoints', []);
        fixture.componentRef.setInput('setupMissing', 0);
        fixture.detectChanges();
        expect(query(fixture, 'explore-history')).toBeNull();
        expect(query(fixture, 'explore-setup')).toBeNull();
        expect(texts(fixture, '.start__hint')).toHaveLength(1);
    });
});

describe('ExploreSearchComponent', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    it('sends the settled query and picks a result from the keyboard', () => {
        const fixture = TestBed.createComponent(ExploreSearchComponent);
        fixture.detectChanges();
        const queries = jest.fn();
        const picked = jest.fn();
        fixture.componentInstance.queryChanged.subscribe(queries);
        fixture.componentInstance.picked.subscribe(picked);
        const input = query<HTMLInputElement>(fixture, 'explore-search');
        if (!input) throw new Error('no search field');
        const type = (value: string) => {
            input.value = value;
            input.dispatchEvent(new Event('input'));
        };
        const press = (key: string) =>
            input.dispatchEvent(new KeyboardEvent('keydown', { key }));

        type('an');
        type('anna');
        expect(queries).not.toHaveBeenCalled();
        jest.advanceTimersByTime(EXPLORE_SEARCH_DEBOUNCE_MS);
        expect(queries).toHaveBeenCalledTimes(1);
        expect(queries).toHaveBeenCalledWith('anna');

        fixture.componentRef.setInput('results', [
            node('person:1', 'Anna Vell'),
            node('movie:20', 'Anna of the Harbour', 2021),
        ]);
        fixture.detectChanges();
        expect(input.getAttribute('aria-expanded')).toBe('true');
        expect(texts(fixture, '[role="option"] .search__title')).toHaveLength(
            2
        );

        press('ArrowDown');
        fixture.detectChanges();
        expect(input.getAttribute('aria-activedescendant')).toBe(
            `${fixture.componentInstance.listId}-1`
        );
        press('Enter');
        fixture.detectChanges();
        expect(picked).toHaveBeenCalledWith(
            expect.objectContaining({ key: 'movie:20' })
        );
        expect(input.value).toBe('');
        expect(input.getAttribute('aria-expanded')).toBe('false');
    });

    it('closes on Escape and stays closed for a one-letter query', () => {
        const fixture = TestBed.createComponent(ExploreSearchComponent);
        fixture.detectChanges();
        const input = query<HTMLInputElement>(fixture, 'explore-search');
        if (!input) throw new Error('no search field');
        input.value = 'a';
        input.dispatchEvent(new Event('input'));
        fixture.detectChanges();
        expect(input.getAttribute('aria-expanded')).toBe('false');
        input.value = 'an';
        input.dispatchEvent(new Event('input'));
        fixture.detectChanges();
        expect(input.getAttribute('aria-expanded')).toBe('true');
        input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
        fixture.detectChanges();
        expect(input.getAttribute('aria-expanded')).toBe('false');
    });
});

describe('ExploreViewComponent', () => {
    function setup(inputs: Record<string, unknown>) {
        const fixture = TestBed.createComponent(ExploreViewComponent);
        for (const [name, value] of Object.entries(inputs))
            fixture.componentRef.setInput(name, value);
        fixture.detectChanges();
        return fixture;
    }

    it('filters the map and the panel together and offers a way back', () => {
        const fixture = setup({
            state: 'ready',
            graph: movieGraph,
            canMatchLibrary: true,
            availability: new Map([['movie:20', match('Harbour Portal')]]),
        });
        expect(fixture.componentInstance.visibleGraph()?.links).toHaveLength(3);
        expect(query(fixture, 'explore-filter-reset')).toBeNull();

        query<HTMLButtonElement>(fixture, 'explore-filter-library')?.click();
        fixture.detectChanges();
        expect(
            fixture.componentInstance
                .visibleGraph()
                ?.links.map((link) => link.node.key)
        ).toEqual(['movie:20']);
        expect(query(fixture, 'explore-node-person:1')).toBeNull();
        expect(query(fixture, 'explore-node-movie:20')).not.toBeNull();

        query<HTMLButtonElement>(fixture, 'explore-filter-reset')?.click();
        fixture.detectChanges();
        expect(fixture.componentInstance.hiddenCount()).toBe(0);
    });

    it('steps back along the trail, then to the start, then out', () => {
        const fixture = setup({
            state: 'ready',
            graph: movieGraph,
            trail: [
                { key: 'person:1', title: 'Anna Vell' },
                { key: 'movie:10', title: 'Northern Route' },
            ],
        });
        const trail = jest.fn();
        const home = jest.fn();
        const out = jest.fn();
        fixture.componentInstance.trailSelected.subscribe(trail);
        fixture.componentInstance.homeSelected.subscribe(home);
        fixture.componentInstance.backClicked.subscribe(out);
        // The workspace header's Back drives it.
        const back = () =>
            TestBed.inject(WorkspaceBackNavigationService).goBack();

        back();
        expect(trail).toHaveBeenCalledWith('person:1');

        fixture.componentRef.setInput('trail', [
            { key: 'movie:10', title: 'Northern Route' },
        ]);
        fixture.detectChanges();
        back();
        expect(home).toHaveBeenCalledTimes(1);
        query<HTMLButtonElement>(fixture, 'explore-home')?.click();
        expect(home).toHaveBeenCalledTimes(2);

        fixture.componentRef.setInput('state', 'start');
        fixture.componentRef.setInput('trail', []);
        fixture.detectChanges();
        back();
        expect(out).toHaveBeenCalledTimes(1);

        // A start screen that failed or has TMDB off has no map to leave.
        for (const state of ['error', 'tmdb-off'] as const) {
            fixture.componentRef.setInput('state', state);
            fixture.detectChanges();
            back();
        }
        expect(out).toHaveBeenCalledTimes(3);
        expect(home).toHaveBeenCalledTimes(2);
    });

    it('hides search while TMDB is off', () => {
        const fixture = setup({ state: 'tmdb-off' });
        expect(query(fixture, 'explore-search')).toBeNull();
    });
});
