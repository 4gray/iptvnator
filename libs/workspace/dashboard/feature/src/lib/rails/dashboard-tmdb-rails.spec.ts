import {
    EnvironmentInjector,
    createEnvironmentInjector,
    signal,
} from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
    SourceChoiceService,
    SourceStatusService,
} from '@iptvnator/portal/shared/data-access';
import type { CatalogTitleMatch } from '@iptvnator/shared/interfaces';
import {
    connectDashboardTmdbRails,
    type DashboardTmdbRailsHost,
    keepDashboardTmdbSourcesChecked,
} from './dashboard-tmdb-rails';

function connect() {
    const state = {
        trending: signal(true),
        recommendations: signal(true),
        favoritesLoaded: signal(false),
        continueWatchingSettled: signal(false),
        recentVod: signal<unknown[]>([]),
        playbackPositions: signal<unknown>(null),
        preferences: signal(''),
    };
    const trendingLoad = jest.fn(() => Promise.resolve());
    const recommendationsLoad = jest.fn(() => Promise.resolve());
    const host: DashboardTmdbRailsHost = {
        dashboardRails: () => ({
            tmdbTrending: state.trending(),
            tmdbRecommendations: state.recommendations(),
        }),
        languageTick: () => 0,
        data: {
            globalFavoritesLoaded: () => state.favoritesLoaded(),
            continueWatchingSettled: () => state.continueWatchingSettled(),
            globalRecentVodItems: () => state.recentVod(),
            playbackPositions$: () => state.playbackPositions(),
            globalFavoriteItems: () => [],
            playlists: () => [],
        },
        trendingService: { load: trendingLoad },
        recommendationsService: {
            load: recommendationsLoad,
            preferencesSignature: () => state.preferences(),
        },
    };
    const injector = createEnvironmentInjector(
        [],
        TestBed.inject(EnvironmentInjector)
    );
    injector.runInContext(() => connectDashboardTmdbRails(host));
    TestBed.tick();
    return { state, trendingLoad, recommendationsLoad, injector };
}

describe('connectDashboardTmdbRails', () => {
    it('keeps both title matches back until Continue Watching has settled', () => {
        const { state, trendingLoad, recommendationsLoad } = connect();

        state.favoritesLoaded.set(true);
        TestBed.tick();

        // Favorites alone used to start the matches, which then held the
        // DB worker while the playback positions waited behind them.
        expect(trendingLoad).not.toHaveBeenCalled();
        expect(recommendationsLoad).not.toHaveBeenCalled();

        state.continueWatchingSettled.set(true);
        TestBed.tick();

        expect(trendingLoad).toHaveBeenCalledTimes(1);
        expect(recommendationsLoad).toHaveBeenCalledTimes(1);
    });

    it('waits for the favorites as well', () => {
        const { state, trendingLoad, recommendationsLoad } = connect();

        state.continueWatchingSettled.set(true);
        TestBed.tick();

        expect(trendingLoad).not.toHaveBeenCalled();
        expect(recommendationsLoad).not.toHaveBeenCalled();
    });

    it('never loads a rail the user turned off', () => {
        const { state, trendingLoad, recommendationsLoad } = connect();
        state.trending.set(false);
        state.recommendations.set(false);

        state.favoritesLoaded.set(true);
        state.continueWatchingSettled.set(true);
        TestBed.tick();

        expect(trendingLoad).not.toHaveBeenCalled();
        expect(recommendationsLoad).not.toHaveBeenCalled();
    });

    it('reloads recommendations when episode positions arrive after history', () => {
        const { state, trendingLoad, recommendationsLoad } = connect();
        state.favoritesLoaded.set(true);
        state.continueWatchingSettled.set(true);
        state.recentVod.set([{ id: 1, source: 'xtream', type: 'series' }]);
        TestBed.tick();

        state.playbackPositions.set(new Map([[501, { seriesXtreamId: 77 }]]));
        TestBed.tick();

        expect(trendingLoad).toHaveBeenCalledTimes(1);
        expect(recommendationsLoad).toHaveBeenCalledTimes(2);
    });

    it('reloads recommendations when the history changes, trending only once', () => {
        const { state, trendingLoad, recommendationsLoad } = connect();
        state.favoritesLoaded.set(true);
        state.continueWatchingSettled.set(true);
        TestBed.tick();

        state.recentVod.set([{ id: 1 }]);
        TestBed.tick();

        expect(trendingLoad).toHaveBeenCalledTimes(1);
        expect(recommendationsLoad).toHaveBeenCalledTimes(2);
    });

    it('reloads recommendations when a watched title is switched off', () => {
        const { state, trendingLoad, recommendationsLoad } = connect();
        state.favoritesLoaded.set(true);
        state.continueWatchingSettled.set(true);
        TestBed.tick();

        state.preferences.set('muted');
        TestBed.tick();

        expect(trendingLoad).toHaveBeenCalledTimes(1);
        expect(recommendationsLoad).toHaveBeenCalledTimes(2);
    });
});

describe('keepDashboardTmdbSourcesChecked', () => {
    it('checks the sources of the rails that are shown', () => {
        const ensureChecked = jest.fn();
        const source = (id: string) => ({
            playlist: { _id: id, title: id, url: `http://${id}.test` },
            status: { reachability: 'unknown' },
        });
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: SourceChoiceService,
                    useValue: {
                        sources: () =>
                            new Map(
                                ['trending', 'similar'].map((id) => [
                                    id,
                                    source(id),
                                ])
                            ),
                    },
                },
                {
                    provide: SourceStatusService,
                    useValue: {
                        supportsStatusFilter: true,
                        tracks: () => true,
                        ensureChecked,
                    },
                },
            ],
        });
        const shown = signal({
            tmdbTrending: true,
            tmdbRecommendations: false,
        });
        const rail = (playlistId: string) => {
            const match = { playlistId } as CatalogTitleMatch;
            return {
                items: () => [{ match }, { match: null }],
                candidates: () => [match],
            };
        };
        TestBed.runInInjectionContext(() =>
            keepDashboardTmdbSourcesChecked(
                shown,
                rail('trending'),
                rail('similar')
            )
        );
        const checked = () =>
            ensureChecked.mock.calls.map(([playlist]) => playlist._id);
        TestBed.tick();
        TestBed.tick();
        expect(new Set(checked())).toEqual(new Set(['trending']));

        shown.set({ tmdbTrending: true, tmdbRecommendations: true });
        TestBed.tick();
        expect(checked()).toContain('similar');
    });
});
