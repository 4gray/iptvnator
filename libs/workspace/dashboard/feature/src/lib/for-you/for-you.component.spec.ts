import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { TranslateModule } from '@ngx-translate/core';
import {
    DashboardDataService,
    ForYouCard,
    ForYouPreferencesService,
    ForYouSeed,
    ForYouService,
    ForYouView,
} from '@iptvnator/workspace/dashboard/data-access';
import { ForYouComponent } from './for-you.component';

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
    const empty: ForYouView = { top: [], groups: [], total: 0 };

    let available: boolean;
    const view = signal<ForYouView>(empty);
    const seeds = signal<ForYouSeed[]>([]);
    const loading = signal(false);
    const load = jest.fn(async () => undefined);

    function render() {
        TestBed.configureTestingModule({
            imports: [ForYouComponent, TranslateModule.forRoot()],
            providers: [
                provideRouter([]),
                {
                    provide: ForYouService,
                    useValue: {
                        view,
                        seeds,
                        loading,
                        load,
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
        view.set({ top: [], groups: [{ seed, cards: [card] }], total: 1 });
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
        view.set({ top: [], groups: [{ seed, cards: [card] }], total: 1 });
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
});
