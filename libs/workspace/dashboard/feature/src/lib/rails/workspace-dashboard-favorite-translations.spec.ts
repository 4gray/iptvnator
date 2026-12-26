import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { MatSnackBar } from '@angular/material/snack-bar';
import { Router } from '@angular/router';
import { Store } from '@ngrx/store';
import { TranslateService } from '@ngx-translate/core';
import { NEVER, Subject } from 'rxjs';
import { PlaylistRefreshActionService } from '@iptvnator/playlist/shared/ui';
import { COLLECTION_VIEW_STATE_KEY } from '@iptvnator/portal/shared/util';
import { RuntimeCapabilitiesService, SettingsStore } from '@iptvnator/services';
import { PlaylistDeleteActionService } from '@iptvnator/services/playlist-delete-action';
import { DialogService } from '@iptvnator/ui/components';
import { WORKSPACE_SHELL_ACTIONS } from '@iptvnator/workspace/shell/util';
import {
    DashboardDataService,
    DashboardSourceExpiryService,
    DashboardTrendingService,
    DashboardRecommendationsService,
    type DashboardFavoriteItem,
    type GlobalRecentItem,
} from '@iptvnator/workspace/dashboard/data-access';
import { DashboardHeroTmdbService } from './dashboard-hero-tmdb.service';
import { DashboardLiveEpgPresenter } from './dashboard-live-epg.presenter';
import { WorkspaceDashboardRailsComponent } from './workspace-dashboard-rails.component';

function baseProviders() {
    return [
        ...[
            MatDialog,
            MatSnackBar,
            Router,
            Store,
            DialogService,
            PlaylistDeleteActionService,
            PlaylistRefreshActionService,
            WORKSPACE_SHELL_ACTIONS,
            RuntimeCapabilitiesService,
            DashboardTrendingService,
            DashboardRecommendationsService,
        ].map((provide) => ({ provide, useValue: {} })),
        { provide: SettingsStore, useValue: {} },
        {
            provide: DashboardLiveEpgPresenter,
            useValue: { connect: jest.fn() },
        },
        {
            provide: DashboardSourceExpiryService,
            useValue: { facts: signal(new Map()) },
        },
    ];
}

describe('dashboard favorite status translations', () => {
    it.each([
        'onLangChange',
        'onDefaultLangChange',
        'onTranslationChange',
    ] as const)(
        'refreshes both rails on %s without reloading favorites',
        (event) => {
            let language = 'en';
            const events = {
                onLangChange: new Subject(),
                onDefaultLangChange: new Subject(),
                onTranslationChange: new Subject(),
            };
            const saved: DashboardFavoriteItem = {
                id: 1,
                favorite_id: 1,
                source: 'xtream',
                playlist_id: 'p',
                category_id: '1',
                xtream_id: 7,
                type: 'movie',
                title: 'Saved',
                added_at: '2026-01-01',
                catalogStatus: 'missing',
            };
            TestBed.configureTestingModule({
                providers: [
                    ...baseProviders(),
                    {
                        provide: TranslateService,
                        useValue: {
                            ...events,
                            instant: (key: string) => `${language}:${key}`,
                        },
                    },
                    {
                        provide: DashboardDataService,
                        useValue: {
                            globalFavoriteItems: signal([saved]),
                            globalFavoriteLiveItems: signal([
                                {
                                    ...saved,
                                    type: 'live',
                                    catalogStatus: 'unknown',
                                },
                            ]),
                            getGlobalFavoriteLink: () => [],
                            getGlobalFavoriteNavigationState: () => undefined,
                            reloadGlobalRecentItems: jest.fn(),
                            reloadGlobalFavorites: jest.fn(),
                        },
                    },
                ],
            });
            const component = TestBed.runInInjectionContext(
                () => new WorkspaceDashboardRailsComponent()
            );
            expect(component.liveFavoriteCards()[0].subtitle).toBe(
                'en:WORKSPACE.GLOBAL_FAVORITES.CATALOG_UNKNOWN'
            );
            expect(component.favoriteMoviesAndSeriesCards()[0].subtitle).toBe(
                'en:WORKSPACE.GLOBAL_FAVORITES.CATALOG_MISSING'
            );
            language = 'de';
            events[event].next({});
            expect(component.liveFavoriteCards()[0].subtitle).toBe(
                'de:WORKSPACE.GLOBAL_FAVORITES.CATALOG_UNKNOWN'
            );
            expect(component.favoriteMoviesAndSeriesCards()[0].subtitle).toBe(
                'de:WORKSPACE.GLOBAL_FAVORITES.CATALOG_MISSING'
            );
        }
    );
});

it('keeps colliding Stalker history cards and poster failures separate', async () => {
    const item: GlobalRecentItem = {
        id: 'synthetic-film',
        title: 'Synthetic Film',
        type: 'movie',
        source: 'stalker',
        playlist_id: 'synthetic-source',
        category_id: 'vod',
        xtream_id: 1,
        viewed_at: '2026-01-01T12:00:00Z',
    };
    const series: GlobalRecentItem = {
        ...item,
        title: 'Synthetic Series',
        type: 'series',
        stalker_item: {
            id: item.id,
            favoriteContentType: 'series',
            is_series: true,
        },
    };
    const items = [item, series];
    const seriesPoster = 'https://image.tmdb.org/t/p/w500/synthetic-series.jpg';
    const posterUrl = 'https://image.tmdb.org/t/p/w500/synthetic-poster.jpg';
    const link = ['/workspace/global-recent'];
    const rails = signal({
        continueWatching: false,
        liveFavorites: false,
        recentSources: false,
        xtreamRecentlyAdded: false,
        tmdbTrending: false,
        tmdbRecommendations: false,
    });
    const getExtras = jest.fn(async (entry: GlobalRecentItem) => ({
        posterUrl: entry.type === 'series' ? seriesPoster : posterUrl,
    }));
    TestBed.configureTestingModule({
        providers: [
            ...baseProviders(),
            { provide: SettingsStore, useValue: { dashboardRails: rails } },
            {
                provide: DashboardHeroTmdbService,
                useValue: {
                    isEnabled: () => true,
                    keyFor: (entry: GlobalRecentItem) => entry.title,
                    getExtras,
                },
            },
            {
                provide: TranslateService,
                useValue: {
                    onLangChange: NEVER,
                    onDefaultLangChange: NEVER,
                    onTranslationChange: NEVER,
                },
            },
            {
                provide: DashboardDataService,
                useValue: {
                    continueWatchingItems: () => items,
                    continueWatchingSettled: () => true,
                    globalFavoritesLoading: () => false,
                    globalRecentLoading: () => false,
                    globalRecentLiveItems: () => [],
                    globalRecentVodItems: () => items,
                    getPlaybackPositionForItem: () => null,
                    getRecentItemLink: () => link,
                    getRecentItemDetailNavigationState: () => undefined,
                    getRecentItemResumeNavigation: () => null,
                    reloadGlobalRecentItems: jest.fn(),
                    reloadGlobalFavorites: jest.fn(),
                    reloadPlaybackPositions: jest.fn(),
                    xtreamPlaylistCount: () => 0,
                },
            },
        ],
    });
    const component = TestBed.runInInjectionContext(
        () => new WorkspaceDashboardRailsComponent()
    );
    component.continueWatchingPosters.setVisibleCards(
        component.continueWatchingCards()
    );
    TestBed.tick();
    expect(getExtras).not.toHaveBeenCalled();

    rails.update((current) => ({ ...current, continueWatching: true }));
    TestBed.tick();
    await Promise.resolve();
    expect(component.continueWatchingCards()[0]).toMatchObject({
        imageUrl: posterUrl,
        link,
    });
    const [movieCard, seriesCard] = component.continueWatchingCards();
    expect(seriesCard).toMatchObject({ imageUrl: seriesPoster, link });
    expect(seriesCard.id).not.toBe(movieCard.id);
    component.continueWatchingPosters.markFailed({
        id: seriesCard.id,
        imageUrl: seriesPoster,
    });
    expect(
        component.continueWatchingCards().map((card) => card.imageUrl)
    ).toEqual([posterUrl, undefined]);
    expect(component.continueWatchingSeeAllState()).toMatchObject({
        [COLLECTION_VIEW_STATE_KEY]: { selectedContentType: 'movie' },
    });
});
