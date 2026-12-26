import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { TranslateModule } from '@ngx-translate/core';
import {
    TmdbApiService,
    TmdbRuntimeService,
} from '@iptvnator/shared/tmdb-runtime';
import {
    DashboardDataService,
    ForYouCard,
    ForYouListsService,
    ForYouPreferencesService,
    ForYouSeed,
    ForYouService,
    ForYouView,
} from '@iptvnator/workspace/dashboard/data-access';
import { ForYouComponent } from './for-you.component';

jest.mock('@iptvnator/portal/shared/data-access', () => ({
    ...jest.requireActual('@iptvnator/portal/shared/data-access'),
    keepChosenSourcesChecked: jest.fn(),
}));

describe('ForYouComponent', () => {
    const seed: ForYouSeed = {
        key: 'movie:glass harbour',
        title: 'Glass Harbour',
        origin: 'watched',
        type: 'movie',
        posterUrl: null,
        item: { title: 'Glass Harbour', type: 'movie' },
    };
    const card: ForYouCard = {
        key: 'movie:900102',
        tmdbId: 900102,
        mediaType: 'movie',
        title: 'Paper Lanterns',
        originalTitle: null,
        year: 2030,
        posterUrl: null,
        rating: null,
        seedTitle: seed.title,
        seedTitles: [seed.title],
        genres: ['DRAMA'],
        match: {
            queryTitle: 'Paper Lanterns',
            playlistId: 'pl-1',
            playlistName: 'Demo Portal',
            categoryId: 7,
            xtreamId: 12,
            type: 'movie',
            trailingYear: null,
        },
    };
    const empty: ForYouView = {
        top: [],
        groups: [],
        mix: [],
        genres: [],
        total: 0,
    };
    const genre = signal<string | null>(null);

    let available: boolean;
    const view = signal<ForYouView>(empty);
    const seeds = signal<ForYouSeed[]>([]);
    const loading = signal(false);
    const load = jest.fn(async () => undefined);
    const refresh = jest.fn(async () => undefined);

    function render() {
        TestBed.configureTestingModule({
            imports: [ForYouComponent, TranslateModule.forRoot()],
            providers: [
                provideRouter([]),
                { provide: TmdbApiService, useValue: {} },
                { provide: TmdbRuntimeService, useValue: {} },
                {
                    provide: ForYouService,
                    useValue: {
                        view,
                        seeds,
                        loading,
                        genre,
                        candidateMatches: () => [],
                        load,
                        refresh,
                        get isAvailable() {
                            return available;
                        },
                    },
                },
                {
                    provide: DashboardDataService,
                    useValue: {
                        reloadGlobalRecentItems: async () => undefined,
                        reloadGlobalFavorites: async () => undefined,
                        reloadPlaybackPositions: async () => undefined,
                        globalFavoritesLoaded: () => true,
                        globalRecentVodItems: () => [],
                        globalFavoriteItems: () => [],
                        playbackPositions$: () => null,
                        playlists: () => [],
                    },
                },
            ],
        });
        const fixture = TestBed.createComponent(ForYouComponent);
        fixture.detectChanges();
        return fixture;
    }

    beforeAll(() => {
        // The rails measure themselves; jsdom has no ResizeObserver.
        (globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= class {
            observe = jest.fn();
            unobserve = jest.fn();
            disconnect = jest.fn();
        };
    });

    beforeEach(() => {
        localStorage.clear();
        available = true;
        view.set(empty);
        seeds.set([]);
        loading.set(false);
        genre.set(null);
        load.mockClear();
    });

    afterEach(() => TestBed.resetTestingModule());

    it('asks for TMDB when the suggestions cannot be built', () => {
        available = false;
        const fixture = render();
        expect(fixture.componentInstance.state()).toBe('tmdb-off');
    });

    it('tells an empty history from a history with nothing to suggest', () => {
        const fixture = render();
        expect(fixture.componentInstance.state()).toBe('no-seeds');
        seeds.set([seed]);
        expect(fixture.componentInstance.state()).toBe('no-cards');
        loading.set(true);
        expect(fixture.componentInstance.state()).toBe('loading');
    });

    it('lists the titles it starts from, and the switched-off ones after them', () => {
        seeds.set([seed]);
        view.set({
            ...empty,
            groups: [{ seed, cards: [card] }],
            mix: [card],
            genres: ['DRAMA'],
            total: 1,
        });
        const fixture = render();
        TestBed.inject(ForYouPreferencesService).setMuted(
            { key: 'movie:old', title: 'Old Title' },
            true
        );

        expect(load).toHaveBeenCalled();
        expect(fixture.componentInstance.rails()).toHaveLength(1);
        expect(
            fixture.componentInstance
                .seedRows()
                .map((row) => [row.title, row.on, row.count])
        ).toEqual([
            ['Glass Harbour', true, 1],
            ['Old Title', false, 0],
        ]);
    });

    it('hides a card on "Not interested" and mutes a title from its switch', () => {
        seeds.set([seed]);
        view.set({
            ...empty,
            groups: [{ seed, cards: [card] }],
            mix: [card],
            genres: ['DRAMA'],
            total: 1,
        });
        const fixture = render();
        const preferences = TestBed.inject(ForYouPreferencesService);
        const [rail] = fixture.componentInstance.rails();

        fixture.componentInstance.onAction({
            action: (rail.cards[0].actions ?? [])[0],
            card: rail.cards[0],
        });
        expect(preferences.dismissed()).toEqual([
            { key: 'movie:900102', title: 'Paper Lanterns' },
        ]);

        fixture.componentInstance.setSeed(
            fixture.componentInstance.seedRows()[0],
            false
        );
        expect([...preferences.mutedKeys()]).toEqual([seed.key]);
    });

    it('switches every title off and back on', () => {
        seeds.set([seed]);
        const fixture = render();
        const preferences = TestBed.inject(ForYouPreferencesService);

        fixture.componentInstance.setAllSeeds(false);
        expect([...preferences.mutedKeys()]).toEqual([seed.key]);
        fixture.componentInstance.setAllSeeds(true);
        expect(preferences.muted()).toEqual([]);

        fixture.componentInstance.refresh();
        expect(refresh).toHaveBeenCalled();
    });

    it('shows a list of the viewer with titles that can be removed', () => {
        const picked: ForYouSeed = {
            key: 'tmdb:movie:900200',
            title: 'Quiet Meridian',
            origin: 'picked',
            type: 'movie',
            posterUrl: null,
            tmdbId: 900200,
        };
        const fixture = render();
        const lists = TestBed.inject(ForYouListsService);
        lists.create('Evening');
        const id = lists.activeList()?.id ?? '';
        lists.addTitle(id, {
            tmdbId: 900200,
            mediaType: 'movie',
            title: picked.title,
            year: null,
            posterUrl: null,
        });
        TestBed.inject(ForYouPreferencesService).setMuted(
            { key: 'movie:old', title: 'Old Title' },
            true
        );
        seeds.set([picked]);
        view.set({
            ...empty,
            groups: [{ seed: picked, cards: [card] }],
            mix: [card],
            genres: ['DRAMA'],
            total: 1,
        });
        fixture.detectChanges();

        // The switched-off history titles belong to the other view.
        expect(
            fixture.componentInstance
                .seedRows()
                .map((row) => [row.title, row.picked])
        ).toEqual([['Quiet Meridian', true]]);
        expect(fixture.componentInstance.rails()[0].label).toBe('FOR_YOU.BEST');
        fixture.componentInstance.setLayout('titles');
        expect(fixture.componentInstance.rails()[0].label).toBe(
            'FOR_YOU.BECAUSE_PICKED'
        );

        // Its switch works like the one of a watched title.
        fixture.componentInstance.setSeed(
            fixture.componentInstance.seedRows()[0],
            false
        );
        expect(lists.activeList()?.titles[0].off).toBe(true);
        seeds.set([]);
        expect(
            fixture.componentInstance
                .seedRows()
                .map((row) => [row.title, row.on])
        ).toEqual([['Quiet Meridian', false]]);
        fixture.componentInstance.setAllSeeds(true);
        expect(lists.activeList()?.titles[0].off).toBeUndefined();
        seeds.set([picked]);

        fixture.componentInstance.removeSeed(
            fixture.componentInstance.seedRows()[0]
        );
        expect(lists.activeList()?.titles).toEqual([]);
    });

    it('shows the type icon in place of a poster that did not load', () => {
        const withPoster = { ...seed, posterUrl: 'http://localhost/p.png' };
        seeds.set([withPoster]);
        const fixture = render();
        const element: HTMLElement = fixture.nativeElement;
        const image = element.querySelector('.for-you__seed-thumb');
        expect(image?.tagName).toBe('IMG');

        image?.dispatchEvent(new Event('error'));
        fixture.detectChanges();
        const thumb = element.querySelector('.for-you__seed-thumb');
        expect(thumb?.tagName).toBe('SPAN');
        expect(thumb?.textContent?.trim()).toBe('movie');
    });

    it('mixes all cards into one ranked rail, then rails by genre', () => {
        const numbered = (index: number, genres: string[]): ForYouCard => ({
            ...card,
            key: `movie:${index}`,
            tmdbId: index,
            title: `Title ${index}`,
            genres,
        });
        const mix = [
            ...Array.from({ length: 18 }, (_, index) =>
                numbered(index + 1, ['DRAMA'])
            ),
            ...Array.from({ length: 4 }, (_, index) =>
                numbered(index + 30, ['COMEDY'])
            ),
            numbered(40, ['WAR']),
        ];
        seeds.set([seed]);
        view.set({
            ...empty,
            mix,
            genres: ['DRAMA', 'COMEDY', 'WAR'],
            total: mix.length,
        });
        const fixture = render();

        expect(
            fixture.componentInstance
                .rails()
                .map((rail) => [rail.label, rail.cards.length])
        ).toEqual([
            ['FOR_YOU.BEST', 18],
            ['PORTALS.GENRES.COMEDY', 4],
            ['FOR_YOU.MORE', 1],
        ]);
        // The reason stays under each card of the mix.
        expect(fixture.componentInstance.rails()[0].cards[0].subtitle).toBe(
            'Glass Harbour'
        );
    });

    it('drops a genre filter no card has any more', () => {
        seeds.set([seed]);
        genre.set('WAR');
        view.set({ ...empty, mix: [card], genres: ['DRAMA'], total: 1 });
        render();
        TestBed.tick();
        expect(genre()).toBeNull();
    });

    it('keeps the panel, and what is typed in it, when the page state changes', () => {
        const fixture = render();
        const element: HTMLElement = fixture.nativeElement;
        const panel = element.querySelector('lib-for-you-lists');
        expect(fixture.componentInstance.state()).toBe('no-seeds');
        expect(panel).not.toBeNull();

        seeds.set([seed]);
        view.set({ ...empty, mix: [card], genres: ['DRAMA'], total: 1 });
        fixture.detectChanges();
        expect(fixture.componentInstance.state()).toBe('ready');
        expect(element.querySelector('lib-for-you-lists')).toBe(panel);
    });
});
