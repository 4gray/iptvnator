import { TestBed } from '@angular/core/testing';
import { SourceChoiceService } from '@iptvnator/portal/shared/data-access';
import { CatalogTitleMatchService } from '@iptvnator/services/catalog-title-match';
import { CatalogTitleMatch } from '@iptvnator/shared/interfaces';
import {
    TmdbApiService,
    TmdbEnrichmentService,
    TmdbRuntimeService,
} from '@iptvnator/shared/tmdb-runtime';
import { DashboardDataService } from './dashboard-data.service';
import { ForYouListsService } from './for-you-lists.service';
import { ForYouPreferencesService } from './for-you-preferences.service';
import { ForYouService } from './for-you.service';

describe('ForYouService', () => {
    const rec = (id: number, title: string) => ({
        id,
        title,
        release_date: '2031-01-01',
        vote_average: 7.5,
        vote_count: 100,
        poster_path: null,
        genre_ids: [18],
    });
    /** A stable number per name: catalog rows and TMDB ids. */
    const numbered = () => {
        const known = new Map<string, number>();
        return (name: string): number => {
            const next = known.get(name) ?? known.size + 1;
            known.set(name, next);
            return next;
        };
    };
    const rowOf = numbered();
    const match = (queryTitle: string): CatalogTitleMatch => ({
        queryTitle,
        playlistId: 'pl-1',
        playlistName: 'Demo Portal',
        categoryId: 7,
        xtreamId: rowOf(queryTitle),
        type: 'movie',
        trailingYear: null,
    });

    /** What TMDB recommends for each watched or favorited title. */
    let recommendations: Record<string, string[]>;
    let recent: { title: string; type: string }[];
    let favorites: { title: string; type: string }[];
    let enrichMovie: jest.Mock;
    let getDetailsForMatch: jest.Mock;
    let matchTitles: jest.Mock;
    let matchChoice: { mode: 'manual'; tmdbId: number } | null;

    function create(): {
        service: ForYouService;
        preferences: ForYouPreferencesService;
    } {
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: TmdbEnrichmentService,
                    useValue: {
                        getMatches: async () => ({ read: () => matchChoice }),
                        isEnabled: () => true,
                        enrichMovie,
                        getDetailsForMatch,
                        enrichTv: jest.fn().mockResolvedValue(null),
                        language: () => 'en',
                    },
                },
                {
                    provide: SourceChoiceService,
                    useValue: { rankOf: () => undefined },
                },
                { provide: TmdbApiService, useValue: {} },
                { provide: TmdbRuntimeService, useValue: {} },
                {
                    provide: CatalogTitleMatchService,
                    useValue: {
                        isAvailable: true,
                        matchTitles,
                        visibleMatches: (matches: CatalogTitleMatch[]) =>
                            matches,
                    },
                },
                {
                    provide: DashboardDataService,
                    useValue: {
                        globalRecentVodItems: () => recent,
                        globalRecentItems: () => recent,
                        globalFavoriteItems: () => favorites,
                        getPlaybackPositionForItem: () => null,
                        playlists: () => [{ _id: 'pl-1' }],
                    },
                },
            ],
        });
        return {
            service: TestBed.inject(ForYouService),
            preferences: TestBed.inject(ForYouPreferencesService),
        };
    }

    beforeEach(() => {
        matchChoice = null;
        localStorage.clear();
        recommendations = {
            Alpha: ['One', 'Two', 'Three', 'Four'],
            Beta: ['Two', 'Three', 'Four', 'Five'],
            Gamma: ['Six'],
        };
        recent = [
            { title: 'Alpha', type: 'movie' },
            { title: 'Beta', type: 'movie' },
        ];
        favorites = [{ title: 'Gamma', type: 'movie' }];
        const idOf = numbered();
        enrichMovie = jest.fn(async ({ title }: { title: string }) => ({
            recommendations: {
                results: (recommendations[title] ?? []).map((name) =>
                    rec(idOf(name), name)
                ),
            },
        }));
        getDetailsForMatch = jest.fn(async (_type: string, id: number) => ({
            recommendations: {
                results: (id === 501 ? ['Nine', 'Picked two'] : ['Ten']).map(
                    (name) =>
                        rec(name === 'Picked two' ? 502 : idOf(name), name)
                ),
            },
        }));
        matchTitles = jest.fn(async (titles: string[]) => titles.map(match));
    });

    afterEach(() => TestBed.resetTestingModule());

    const groupsOf = (service: ForYouService) =>
        service
            .view()
            .groups.map((group) => [
                group.seed.title,
                group.cards.map((card) => card.title),
            ]);

    it('starts from watched titles and favorites and groups by seed', async () => {
        const { service } = create();
        await service.load();

        expect(
            service.seeds().map((seed) => [seed.title, seed.origin])
        ).toEqual([
            ['Alpha', 'watched'],
            ['Beta', 'watched'],
            ['Gamma', 'favorite'],
        ]);
        expect(service.view().top.map((card) => card.title)).toEqual([
            'Two',
            'Three',
            'Four',
        ]);
        expect(groupsOf(service)).toEqual([
            ['Alpha', ['One']],
            ['Beta', ['Five']],
            ['Gamma', ['Six']],
        ]);
        // One catalog match per seed, and only for titles not matched yet.
        expect(matchTitles.mock.calls.map(([titles]) => titles)).toEqual([
            ['One', 'Two', 'Three', 'Four'],
            ['Five'],
            ['Six'],
        ]);
    });

    it('never suggests what is already watched or in favorites', async () => {
        recommendations['Alpha'] = ['Beta', 'Gamma', 'One'];
        const { service } = create();
        await service.load();
        expect(groupsOf(service)[0]).toEqual(['Alpha', ['One']]);
    });

    it('applies a mute and a dismissal without a reload', async () => {
        const { service, preferences } = create();
        await service.load();
        matchTitles.mockClear();

        preferences.setMuted(
            { key: service.seeds()[0].key, title: 'Alpha' },
            true
        );
        expect(service.seeds().map((seed) => seed.title)).toEqual([
            'Beta',
            'Gamma',
        ]);
        expect(groupsOf(service)).toEqual([
            ['Beta', ['Two', 'Three', 'Four', 'Five']],
            ['Gamma', ['Six']],
        ]);

        preferences.dismiss({ key: 'movie:2', title: 'Two' });
        expect(groupsOf(service)[0]).toEqual([
            'Beta',
            ['Three', 'Four', 'Five'],
        ]);
        expect(matchTitles).not.toHaveBeenCalled();
    });

    it('skips a load whose inputs did not change and retries a seed TMDB missed', async () => {
        const { service } = create();
        await service.load();
        await service.load();
        expect(enrichMovie).toHaveBeenCalledTimes(3);

        TestBed.resetTestingModule();
        enrichMovie.mockClear();
        enrichMovie.mockImplementationOnce(async () => {
            throw new Error('offline');
        });
        const retried = create().service;
        await retried.load();
        expect(groupsOf(retried).map(([title]) => title)).not.toContain(
            'Alpha'
        );
        await retried.load();
        expect(enrichMovie).toHaveBeenCalledTimes(6);
    });

    it('builds the page from the active list instead of the history', async () => {
        const { service } = create();
        const lists = TestBed.inject(ForYouListsService);
        lists.create('Evening');
        const id = lists.activeList()?.id ?? '';
        const pick = (tmdbId: number, title: string) => ({
            tmdbId,
            mediaType: 'movie' as const,
            title,
            year: null,
            posterUrl: null,
        });
        lists.addTitle(id, pick(501, 'Picked one'));
        lists.addTitle(id, pick(502, 'Picked two'));
        await service.load();

        expect(enrichMovie).not.toHaveBeenCalled();
        expect(getDetailsForMatch.mock.calls).toEqual([
            ['movie', 501],
            ['movie', 502],
        ]);
        expect(
            service.seeds().map((seed) => [seed.title, seed.origin])
        ).toEqual([
            ['Picked one', 'picked'],
            ['Picked two', 'picked'],
        ]);
        expect(service.view().genres).toEqual(['DRAMA']);
        expect(service.view().mix.map((card) => card.title)).toEqual([
            'Nine',
            'Ten',
        ]);
        // A title of the list is not suggested back to it.
        expect(groupsOf(service)).toEqual([
            ['Picked one', ['Nine']],
            ['Picked two', ['Ten']],
        ]);

        // A title switched off in the list stops counting at once.
        lists.setTitlesOff(id, true, 'tmdb:movie:502');
        expect(groupsOf(service)).toEqual([['Picked one', ['Nine']]]);
        await service.load();
        expect(groupsOf(service)).toEqual([['Picked one', ['Nine']]]);

        // Removed from the list, it may be suggested by the other title.
        lists.removeTitle(id, 'tmdb:movie:502');
        await service.load();
        expect(groupsOf(service)).toEqual([
            ['Picked one', ['Nine', 'Picked two']],
        ]);
        lists.addTitle(id, pick(502, 'Picked two'));
        await service.load();

        lists.select(null);
        await service.load();
        expect(service.seeds().map((seed) => seed.origin)).toEqual([
            'watched',
            'watched',
            'favorite',
        ]);
    });

    it('asks again on refresh', async () => {
        const { service } = create();
        await service.load();
        await service.refresh();
        expect(enrichMovie).toHaveBeenCalledTimes(6);
    });

    it('asks the catalog again after a lookup that found nothing', async () => {
        matchTitles.mockResolvedValueOnce([]);
        const { service } = create();
        await service.load();
        await service.load();
        // Three seeds twice: the first, empty answer was not kept as final.
        expect(enrichMovie).toHaveBeenCalledTimes(6);
        expect(groupsOf(service).map(([title]) => title)).toContain('Alpha');
    });

    it('loads again once a watched title is matched to another TMDB entry', async () => {
        recent = [
            {
                title: 'Alpha',
                type: 'movie',
                source: 'xtream',
                playlist_id: 'pl-1',
                xtream_id: 41,
            } as (typeof recent)[number],
        ];
        favorites = [];
        const { service } = create();
        await service.load();
        const asked = () =>
            enrichMovie.mock.calls.length +
            getDetailsForMatch.mock.calls.length;
        const before = asked();
        await service.load();
        expect(asked()).toBe(before);

        matchChoice = { mode: 'manual', tmdbId: 777 };
        await service.load();
        expect(asked()).toBeGreaterThan(before);
    });

    it('shows nothing of the previous viewer after a profile switch', async () => {
        const { service } = create();
        await service.load();
        expect(service.view().total).toBeGreaterThan(0);

        window.dispatchEvent(new Event('iptvnator-profile-switched'));
        expect(service.view().total).toBe(0);
        expect(service.seeds()).toEqual([]);
    });

    it('drops the answer of a load that a profile switch overtook', async () => {
        let release: () => void = () => undefined;
        matchTitles.mockImplementationOnce(
            (titles: string[]) =>
                new Promise((resolve) => {
                    release = () => resolve(titles.map(match));
                })
        );
        const { service } = create();
        const running = service.load();
        await Promise.resolve();
        await Promise.resolve();
        window.dispatchEvent(new Event('iptvnator-profile-switched'));
        release();
        await running;
        expect(service.view().total).toBe(0);
    });
});
