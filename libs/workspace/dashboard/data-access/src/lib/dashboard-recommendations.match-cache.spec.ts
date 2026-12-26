import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { SourceChoiceService } from '@iptvnator/portal/shared/data-access';
import { ParentalLockService, SettingsStore } from '@iptvnator/services';
import { TITLE_MATCH_REQUEST_SIZE } from '@iptvnator/services/catalog-title-match';
import type { CatalogTitleMatch } from '@iptvnator/shared/interfaces';
import { TmdbEnrichmentService } from '@iptvnator/shared/tmdb-runtime';
import { DashboardDataService } from './dashboard-data.service';
import {
    RECOMMENDATION_MATCH_CACHE_KILL_SWITCH_KEY,
    RECOMMENDATION_MATCH_CACHE_TTL_MS,
} from './dashboard-recommendation-match-cache';
import { DashboardRecommendationsService } from './dashboard-recommendations.service';

/**
 * How often the rail asks the database worker, through the real
 * `CatalogTitleMatchService`: only the bridge below it is faked.
 */
describe('DashboardRecommendationsService catalog match cache', () => {
    /** Two answering seeds with twenty TMDB recommendations each. */
    const TITLES = 40;
    const REQUESTS_PER_MATCH = TITLES / TITLE_MATCH_REQUEST_SIZE;

    const lockVersion = signal(0);
    const silentSources = signal(new Set<string>());
    const lockedCategories = signal(new Set<number>());

    let dbMatchTitles: jest.Mock;
    let enrichMovie: jest.Mock;
    let recentVod: object[];
    let recentAll: object[];
    let playlists: { _id: string }[];
    let now: number;
    let service: DashboardRecommendationsService;
    const originalElectron = window.electron;

    const row = (
        queryTitle: string,
        playlistId: string
    ): CatalogTitleMatch => ({
        queryTitle,
        playlistId,
        playlistName: `Synthetic ${playlistId}`,
        categoryId: playlistId === 'pl-1' ? 1 : 2,
        xtreamId: Number(queryTitle.replace(/\D/g, '')),
        type: 'movie',
        trailingYear: null,
    });
    const recommendations = (offset: number) => ({
        recommendations: {
            results: Array.from({ length: 20 }, (_, i) => ({
                id: offset + i,
                title: `Synthetic Film ${offset + i}`,
                release_date: '2010-01-01',
                vote_average: 7,
                vote_count: 10,
                poster_path: null,
                popularity: 10,
            })),
        },
    });
    const watched = (title: string) => ({ title, type: 'movie' });
    /** Full title matches so far. */
    const fullMatches = () =>
        dbMatchTitles.mock.calls.length / REQUESTS_PER_MATCH;

    beforeEach(() => {
        localStorage.removeItem(RECOMMENDATION_MATCH_CACHE_KILL_SWITCH_KEY);
        lockVersion.set(0);
        silentSources.set(new Set());
        lockedCategories.set(new Set());
        now = 1_800_000_000_000;
        jest.spyOn(Date, 'now').mockImplementation(() => now);
        dbMatchTitles = jest.fn(async (titles: string[]) =>
            titles.flatMap((title) => [row(title, 'pl-1'), row(title, 'pl-2')])
        );
        window.electron = {
            dbMatchTitles,
        } as unknown as typeof window.electron;
        // The third seed has no TMDB match, so the rail never latches.
        enrichMovie = jest.fn(async ({ title }: { title: string }) =>
            title === 'Seed A'
                ? recommendations(100)
                : title === 'Seed B'
                  ? recommendations(200)
                  : null
        );
        recentVod = ['Seed A', 'Seed B', 'Seed Unknown'].map(watched);
        recentAll = [...recentVod];
        playlists = [{ _id: 'pl-1' }, { _id: 'pl-2' }];

        TestBed.configureTestingModule({
            providers: [
                {
                    provide: SourceChoiceService,
                    useValue: {
                        rankOf:
                            () =>
                            ({ playlistId }: CatalogTitleMatch) =>
                                silentSources().has(playlistId)
                                    ? null
                                    : { group: 1, order: 0 },
                    },
                },
                {
                    provide: TmdbEnrichmentService,
                    useValue: {
                        getMatches: async () => ({ read: () => null }),
                        isEnabled: () => true,
                        enrichMovie,
                        enrichTv: async () => null,
                        language: () => 'en-US',
                    },
                },
                {
                    provide: ParentalLockService,
                    useValue: {
                        version: lockVersion,
                        withholdsEverything: () => false,
                        isXtreamCategoryLocked: (
                            _playlistId: string,
                            _section: string,
                            categoryId: number
                        ) => lockedCategories().has(categoryId),
                    },
                },
                {
                    provide: SettingsStore,
                    useValue: { stalkerCatalogLab: () => false },
                },
                {
                    provide: DashboardDataService,
                    useValue: {
                        globalRecentVodItems: () => recentVod,
                        globalRecentItems: () => recentAll,
                        globalFavoriteItems: () => [],
                        getPlaybackPositionForItem: () => null,
                        playlists: () => playlists,
                    },
                },
            ],
        });
        service = TestBed.inject(DashboardRecommendationsService);
    });

    afterEach(() => {
        jest.restoreAllMocks();
        localStorage.removeItem(RECOMMENDATION_MATCH_CACHE_KILL_SWITCH_KEY);
        window.electron = originalElectron;
    });

    /** Cumulative full matches after each step of one dashboard session. */
    async function runSession(): Promise<number[]> {
        const counts: number[] = [];
        await service.load();
        counts.push(fullMatches());
        // History, positions and favorites publish while it is loading.
        await Promise.all([service.load(), service.load(), service.load()]);
        counts.push(fullMatches());
        await service.load();
        counts.push(fullMatches());
        // Neither a new seed nor one of the recommended titles.
        recentAll = [...recentAll, watched('Synthetic Unrelated')];
        await service.load();
        counts.push(fullMatches());
        return counts;
    }

    it('matches an unchanged title list once per session', async () => {
        expect(await runSession()).toEqual([1, 1, 1, 1]);
        expect(service.items()).toHaveLength(18);
        // Only the match is kept: the unresolved seed is still asked for,
        // on all five loads.
        expect(
            enrichMovie.mock.calls.filter(
                ([{ title }]) => title === 'Seed Unknown'
            )
        ).toHaveLength(5);
    });

    it('hides a rail of too few cards from the kept answer too', async () => {
        dbMatchTitles.mockImplementation(async (titles: string[]) =>
            titles.includes('Synthetic Film 100')
                ? [row('Synthetic Film 100', 'pl-1')]
                : []
        );
        await service.load();
        await service.load();
        expect(service.items()).toEqual([]);
        expect(fullMatches()).toBe(1);
    });

    it('matches on every load with the kill switch off', async () => {
        localStorage.setItem(RECOMMENDATION_MATCH_CACHE_KILL_SWITCH_KEY, 'off');
        expect(await runSession()).toEqual([1, 3, 4, 5]);
    });

    it('asks again once the answer is ten minutes old', async () => {
        await service.load();
        now += RECOMMENDATION_MATCH_CACHE_TTL_MS - 1;
        await service.load();
        expect(fullMatches()).toBe(1);

        now += 1;
        await service.load();
        expect(fullMatches()).toBe(2);
    });

    it('does not keep the answer when the clock was set back', async () => {
        await service.load();
        now -= 1;
        await service.load();
        expect(fullMatches()).toBe(2);
    });

    it('does not keep an empty answer, which a failure also gives', async () => {
        dbMatchTitles.mockRejectedValueOnce(new Error('worker is gone'));
        await service.load();
        expect(service.items()).toEqual([]);

        dbMatchTitles.mockClear();
        await service.load();
        expect(fullMatches()).toBe(1);
        expect(service.items()).toHaveLength(18);
    });

    it('asks again after the parental lock changed', async () => {
        await service.load();
        lockVersion.update((version) => version + 1);
        await service.load();
        expect(fullMatches()).toBe(2);
    });

    it('asks again after a source was added or removed', async () => {
        await service.load();
        playlists = [{ _id: 'pl-1' }];
        await service.load();
        expect(fullMatches()).toBe(2);
    });

    it('asks again when a new seed changes the title list', async () => {
        await service.load();
        const before = dbMatchTitles.mock.calls.length;
        recentVod = [watched('Seed B'), watched('Seed Unknown')];
        await service.load();
        expect(dbMatchTitles.mock.calls.length).toBeGreaterThan(before);
    });

    it('does not keep an answer the parental lock changed during', async () => {
        dbMatchTitles.mockImplementationOnce(async (titles: string[]) => {
            lockVersion.update((version) => version + 1);
            return titles.map((title) => row(title, 'pl-1'));
        });
        await service.load();

        dbMatchTitles.mockClear();
        await service.load();
        expect(fullMatches()).toBe(1);
        // This one ran under a single lock state and is kept.
        await service.load();
        expect(fullMatches()).toBe(1);
    });

    it('filters and ranks a kept answer by the current lock and sources', async () => {
        await service.load();
        await service.load();
        expect(fullMatches()).toBe(1);
        const shownSources = () => [
            ...new Set(service.items().map((item) => item.match.playlistId)),
        ];
        expect(shownSources()).toEqual(['pl-1']);

        silentSources.set(new Set(['pl-1']));
        expect(shownSources()).toEqual(['pl-2']);

        lockedCategories.set(new Set([2]));
        expect(shownSources()).toEqual([]);
    });
});
