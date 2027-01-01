import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
    TmdbEnrichmentService,
    TmdbRuntimeService,
} from '@iptvnator/shared/tmdb-runtime';
import {
    DashboardHeroTmdbItem,
    DashboardHeroTmdbService,
} from './dashboard-hero-tmdb.service';

describe('DashboardHeroTmdbService', () => {
    const tvDetails = {
        id: 100,
        backdrop_path: '/serial.jpg',
        poster_path: '/synthetic-series.jpg',
        vote_average: 7.4,
        vote_count: 12,
        genres: [
            { id: 1, name: 'Drama' },
            { id: 2, name: 'Comedy' },
        ],
    };

    /**
     * A Stalker recently-viewed entry as stored after the detail view merged
     * TMDB into it: an embedded-VOD series, so the activity row is typed
     * 'movie' while TMDB knows it as a show.
     */
    const stalkerItem: DashboardHeroTmdbItem = {
        title: 'Холод (10 серий)',
        type: 'movie',
        stalker_item: {
            id: '17573',
            category_id: '7',
            series: [1, 2, 3],
            title: 'Холод (10 серий)',
            info: {
                name: 'Холод (10 серий)',
                o_name: 'Kholod',
                releasedate: '2026',
                tmdb_id: 318354,
            },
        },
    } as unknown as DashboardHeroTmdbItem;

    /** A plain VOD entry: nothing marks it as a series, so it leads with movie */
    const plainVodItem = {
        title: 'The Matrix',
        type: 'movie',
        stalker_item: {
            id: '42',
            category_id: 'vod',
            title: 'The Matrix',
            info: {
                name: 'The Matrix',
                releasedate: '1999-03-31',
                tmdb_id: 603,
            },
        },
    } as unknown as DashboardHeroTmdbItem;

    let isEnabled: jest.Mock;
    let language: jest.Mock;
    const locale = signal('en-US');
    let enrichMovie: jest.Mock;
    let enrichTv: jest.Mock;
    let getDetailsForMatch: jest.Mock;
    let choice: unknown;
    const getMatches = () => Promise.resolve({ read: () => choice });

    function createService(
        apiKey = () => 'synthetic-key'
    ): DashboardHeroTmdbService {
        TestBed.configureTestingModule({
            providers: [
                { provide: TmdbRuntimeService, useValue: { apiKey } },
                {
                    provide: TmdbEnrichmentService,
                    useValue: {
                        isEnabled,
                        language,
                        enrichMovie,
                        enrichTv,
                        getDetailsForMatch,
                        getMatches,
                    },
                },
            ],
        });
        return TestBed.inject(DashboardHeroTmdbService);
    }

    beforeEach(() => {
        isEnabled = jest.fn().mockReturnValue(true);
        locale.set('en-US');
        language = jest.fn(locale);
        enrichMovie = jest.fn().mockResolvedValue(null);
        enrichTv = jest.fn().mockResolvedValue(tvDetails);
        getDetailsForMatch = jest.fn();
        choice = null;
    });

    describe("the viewer's TMDB match choice", () => {
        const xtreamMovie = {
            title: 'Synthetic Film',
            type: 'movie',
            source: 'xtream',
            playlist_id: 'pl-1',
            xtream_id: 42,
        } as DashboardHeroTmdbItem;

        it('waits for match storage before trusting a saved cover', async () => {
            const service = createService();
            expect(
                service.choiceFor({ title: 'Synthetic Film', type: 'movie' })
            ).toBeNull();
            expect(service.choiceFor(xtreamMovie)).toBeUndefined();
            const pendingKey = service.keyFor(xtreamMovie);
            await expect(
                service.getExtras(xtreamMovie, null, pendingKey)
            ).resolves.toBeNull();
            expect(enrichMovie).not.toHaveBeenCalled();
            await new Promise((resolve) => setTimeout(resolve, 0));
            expect(service.choiceFor(xtreamMovie)).toBeNull();
            choice = { mode: 'provider' };
            expect(service.choiceFor(xtreamMovie)).toEqual(choice);
        });

        it('loads the title the viewer matched by hand', async () => {
            choice = { mode: 'manual', tmdbId: 604, title: 'Synthetic Match' };
            getDetailsForMatch.mockResolvedValue({ ...tvDetails, id: 604 });
            const service = createService();

            await expect(service.getExtras(xtreamMovie)).resolves.toEqual(
                expect.objectContaining({ rating: '7.4' })
            );
            expect(getDetailsForMatch).toHaveBeenCalledTimes(1);
            expect(getDetailsForMatch).toHaveBeenCalledWith(
                'movie',
                604,
                undefined
            );
        });

        it('refreshes failed poster metadata for the active manual match', async () => {
            choice = { mode: 'manual', tmdbId: 604, title: 'Synthetic Match' };
            getDetailsForMatch
                .mockResolvedValueOnce({ poster_path: '/synthetic-old.jpg' })
                .mockResolvedValueOnce({ poster_path: '/synthetic-new.jpg' });
            const service = createService();
            const first = await service.getExtras(xtreamMovie);
            const key = service.keyFor(xtreamMovie);
            const failedPosterUrls = first?.posterUrl ? [first.posterUrl] : [];
            expect(failedPosterUrls).toHaveLength(1);
            const refreshed = await service.getExtras(xtreamMovie, null, key, {
                failedPosterUrls,
            });
            expect(refreshed?.posterUrl).toContain('synthetic-new.jpg');
            expect(getDetailsForMatch).toHaveBeenLastCalledWith('movie', 604, {
                failedPosterUrls,
            });
            expect(await service.getExtras(xtreamMovie)).toEqual(refreshed);
            expect(getDetailsForMatch).toHaveBeenCalledTimes(2);
        });

        it('keeps movie and TV manual matches with the same numeric id separate', async () => {
            choice = { mode: 'manual', tmdbId: 604, title: 'Synthetic Match' };
            getDetailsForMatch.mockImplementation(
                async (mediaType: string) => ({
                    overview:
                        mediaType === 'movie'
                            ? 'Synthetic movie plot'
                            : 'Synthetic series plot',
                })
            );
            const movie = {
                title: 'Synthetic Entry',
                type: 'movie',
                source: 'stalker',
                playlist_id: 'pl-2',
                stalker_item: {
                    id: '41',
                    category_id: '7',
                    info: { name: 'Synthetic Entry' },
                },
            } as unknown as DashboardHeroTmdbItem;
            const series = {
                ...movie,
                stalker_item: {
                    ...movie.stalker_item,
                    id: '42',
                    favoriteContentType: 'series',
                },
            } as unknown as DashboardHeroTmdbItem;
            const service = createService();
            service.keyFor(movie);
            await Promise.resolve();

            expect((await service.getExtras(movie))?.overview).toBe(
                'Synthetic movie plot'
            );
            expect((await service.getExtras(series))?.overview).toBe(
                'Synthetic series plot'
            );
        });

        it('loads a hand-picked match for a row with no searchable provider title', async () => {
            choice = { mode: 'manual', tmdbId: 604, title: 'Synthetic Match' };
            getDetailsForMatch.mockResolvedValue({
                overview: 'Synthetic manual plot',
            });
            const row = {
                title: 'Unknown',
                type: 'movie',
                source: 'stalker',
                playlist_id: 'pl-2',
                stalker_item: { id: '41', category_id: '7', info: {} },
            } as unknown as DashboardHeroTmdbItem;

            expect((await createService().getExtras(row))?.overview).toBe(
                'Synthetic manual plot'
            );
            expect(getDetailsForMatch).toHaveBeenCalledWith(
                'movie',
                604,
                undefined
            );
        });

        it('shows no TMDB extras when the viewer chose the provider data', async () => {
            choice = { mode: 'provider' };
            const service = createService();
            const stalkerVod = {
                ...stalkerItem,
                source: 'stalker',
                playlist_id: 'pl-2',
            } as DashboardHeroTmdbItem;

            await expect(service.getExtras(stalkerVod)).resolves.toBeNull();
            // The automatic TV retry would otherwise find a show.
            expect(enrichTv).not.toHaveBeenCalled();
            expect(enrichMovie).not.toHaveBeenCalled();
        });

        it('does not retain a cold manual result when the viewer switches back to automatic', async () => {
            choice = { mode: 'manual', tmdbId: 604, title: 'Synthetic Match' };
            getDetailsForMatch.mockResolvedValue({
                ...tvDetails,
                overview: 'Synthetic manual plot',
            });
            enrichMovie.mockResolvedValue({
                ...tvDetails,
                overview: 'Synthetic automatic plot',
            });
            const service = createService();

            expect((await service.getExtras(xtreamMovie))?.overview).toBe(
                'Synthetic manual plot'
            );

            choice = null;
            expect((await service.getExtras(xtreamMovie))?.overview).toBe(
                'Synthetic automatic plot'
            );
        });

        it('keys the lookup by the choice, so a re-match loads again', async () => {
            const service = createService();
            service.keyFor(xtreamMovie); // starts loading the match store
            await new Promise((resolve) => setTimeout(resolve, 0));
            const before = service.keyFor(xtreamMovie);

            choice = { mode: 'manual', tmdbId: 604, title: 'Synthetic Match' };

            expect(service.keyFor(xtreamMovie)).not.toBe(before);
        });

        it('keeps in-flight manual matches under the requested identity', async () => {
            const first = {
                mode: 'manual',
                tmdbId: 604,
                title: 'Synthetic First',
            };
            choice = first;
            const service = createService();
            service.keyFor(xtreamMovie);
            await new Promise((resolve) => setTimeout(resolve, 0));
            const firstKey = service.keyFor(xtreamMovie);
            choice = { mode: 'manual', tmdbId: 605, title: 'Synthetic Second' };
            await expect(
                service.getExtras(xtreamMovie, null, firstKey)
            ).resolves.toBeNull();
            expect(getDetailsForMatch).not.toHaveBeenCalled();

            choice = first;
            getDetailsForMatch.mockImplementation(async (_media, id) => {
                await Promise.resolve();
                return { poster_path: `/synthetic-${id}.jpg` };
            });
            const previous = service.getExtras(xtreamMovie, null, firstKey);
            choice = { mode: 'manual', tmdbId: 605, title: 'Synthetic Second' };
            const current = service.getExtras(xtreamMovie);
            expect((await current)?.posterUrl).toContain('synthetic-605.jpg');
            expect((await previous)?.posterUrl).toContain('synthetic-604.jpg');
            choice = first;
            expect((await service.getExtras(xtreamMovie))?.posterUrl).toContain(
                'synthetic-604.jpg'
            );
            expect(getDetailsForMatch.mock.calls).toEqual([
                ['movie', 604],
                ['movie', 605],
            ]);
        });
    });

    it('asks again after a lookup that found nothing (offline, TMDB down)', async () => {
        const service = createService();
        const movie = { title: 'Synthetic Film', type: 'series' } as const;
        enrichTv.mockResolvedValueOnce(null);

        await expect(service.getExtras(movie)).resolves.toBeNull();
        await expect(service.getExtras(movie)).resolves.not.toBeNull();

        expect(enrichTv).toHaveBeenCalledTimes(2);
    });

    it('returns null when TMDB is disabled or the item is live', async () => {
        isEnabled.mockReturnValue(false);
        const service = createService();
        await expect(
            service.getExtras({ title: 'X', type: 'movie' })
        ).resolves.toBeNull();

        isEnabled.mockReturnValue(true);
        await expect(
            service.getExtras({ title: 'X', type: 'live' })
        ).resolves.toBeNull();
        expect(enrichMovie).not.toHaveBeenCalled();
    });

    it('maps the artwork, rating, genres, overview and year', async () => {
        enrichTv.mockResolvedValue({
            ...tvDetails,
            genres: [
                { id: 1, name: 'Drama' },
                { id: 2, name: 'Comedy' },
                { id: 3, name: 'Crime' },
            ],
            overview: '  A pharmacist enters big business.  ',
            first_air_date: '2024-11-18',
        });
        const service = createService();

        await expect(
            service.getExtras({ title: 'Big Pharma', type: 'series' })
        ).resolves.toEqual({
            backdropUrl: expect.stringContaining('/serial.jpg'),
            posterUrl: 'https://image.tmdb.org/t/p/w500/synthetic-series.jpg',
            rating: '7.4',
            genres: ['Drama', 'Comedy'],
            overview: 'A pharmacist enters big business.',
            year: 2024,
        });
    });

    it('loads the extras again for another TMDB language', async () => {
        const service = createService();
        const item: DashboardHeroTmdbItem = { title: 'Serial', type: 'series' };

        await service.getExtras(item);
        const englishKey = service.keyFor(item);
        await service.getExtras(item);
        expect(enrichTv).toHaveBeenCalledTimes(1);

        locale.set('ru-RU');
        expect(service.keyFor(item)).not.toBe(englishKey);
        await service.getExtras(item);
        expect(enrichTv).toHaveBeenCalledTimes(2);
    });

    it('starts a fresh lookup after the TMDB key changes during a request', async () => {
        const apiKey = signal('synthetic-old-key');
        let finishOldRequest: () => void = () => undefined;
        enrichTv.mockReturnValueOnce(
            new Promise<null>((resolve) => {
                finishOldRequest = () => resolve(null);
            })
        );
        const service = createService(apiKey);
        const item: DashboardHeroTmdbItem = {
            title: 'Synthetic Show',
            type: 'series',
        };
        const oldRequest = service.getExtras(item);

        apiKey.set('synthetic-new-key');
        await expect(service.getExtras(item)).resolves.toMatchObject({
            posterUrl: expect.stringContaining('/synthetic-series.jpg'),
        });
        finishOldRequest();
        await expect(oldRequest).resolves.toBeNull();
        await service.getExtras(item);
        expect(enrichTv).toHaveBeenCalledTimes(2);
    });

    it('drops an in-flight poster when the language changes', async () => {
        let finish = () => undefined as void;
        enrichTv.mockReturnValueOnce(
            new Promise((resolve) => {
                finish = () => resolve({ poster_path: '/synthetic-stale.jpg' });
            })
        );
        const service = createService();
        const item = { title: 'Synthetic Show', type: 'series' } as const;
        const pending = service.getExtras(item);
        locale.set('ru-RU');
        finish();
        await expect(pending).resolves.toBeNull();
        locale.set('en-US');
        expect((await service.getExtras(item))?.posterUrl).toContain(
            'synthetic-series.jpg'
        );
        expect(enrichTv).toHaveBeenCalledTimes(2);
    });

    it('reports a missing overview and year as null', async () => {
        const service = createService();

        const extras = await service.getExtras({
            title: 'No plot',
            type: 'series',
        });

        expect(extras?.overview).toBeNull();
        expect(extras?.year).toBeNull();
    });

    it('falls back to a TV lookup for movie-typed items without a movie match', async () => {
        const service = createService();

        const extras = await service.getExtras({
            title: 'Между нами химия (8 серий)',
            type: 'movie',
        });

        expect(enrichMovie).toHaveBeenCalledTimes(1);
        expect(enrichTv).toHaveBeenCalledTimes(1);
        expect(extras?.backdropUrl).toContain('/serial.jpg');
        expect(extras?.rating).toBe('7.4');
        expect(extras?.genres).toEqual(['Drama', 'Comedy']);
    });

    it('does not retry a catalog-classified Xtream movie as TV', async () => {
        // The Xtream catalog files movies and series apart, so 'movie'
        // there is evidence rather than the ambiguous default.
        enrichMovie.mockResolvedValue(null);
        const service = createService();

        await service.getExtras({
            title: 'Fargo',
            type: 'movie',
            source: 'xtream',
        } as DashboardHeroTmdbItem);

        expect(enrichTv).not.toHaveBeenCalled();
    });

    it('keys the lookup by the whole attempt sequence', async () => {
        // Same title/type/year, different retry policy: one falls back to
        // tv, the other does not, so the memo must not treat them as one.
        const service = createService();
        const ambiguous = { title: 'Fargo', type: 'movie' } as const;
        const catalogClassified = {
            ...ambiguous,
            source: 'xtream',
        } as DashboardHeroTmdbItem;

        expect(service.keyFor(ambiguous)).not.toBe(
            service.keyFor(catalogClassified)
        );
    });

    it('does not retry a series-typed item as a movie', async () => {
        // 'movie' is the answer every row falls back to, so it earns a
        // retry; 'tv' is only reached on positive evidence and must not be
        // traded for a same-titled film — the gate cannot tell an
        // adaptation sharing its show's name and year from the show itself.
        enrichTv.mockResolvedValue(null);
        const service = createService();

        await expect(
            service.getExtras({ title: 'Fargo', type: 'series' })
        ).resolves.toBeNull();
        expect(enrichMovie).not.toHaveBeenCalled();
    });

    it('does not retry as TV when the movie lookup succeeds', async () => {
        enrichMovie.mockResolvedValue({ ...tvDetails, id: 200 });
        const service = createService();

        await service.getExtras({ title: 'Heat', type: 'movie' });

        expect(enrichTv).not.toHaveBeenCalled();
    });

    it('publishes a recovered backdrop even if the hero cached the replacement poster', async () => {
        enrichTv
            .mockResolvedValueOnce({
                ...tvDetails,
                backdrop_path: '/synthetic-old.jpg',
            })
            .mockResolvedValueOnce({
                ...tvDetails,
                backdrop_path: '/synthetic-new.jpg',
            });
        const service = createService();
        const item = { title: 'Synthetic Series', type: 'series' } as const;
        const key = service.keyFor(item);
        const first = await service.getExtras(item);

        const updated = await service.getExtras(item, null, key, {
            failedPosterUrls: [
                'https://image.tmdb.org/t/p/w500/synthetic-old.jpg',
            ],
        });
        await Promise.resolve();
        expect(first?.posterUrl).toBe(updated?.posterUrl);
        expect(service.recoveredExtrasFor(key)?.backdropUrl).toContain(
            'synthetic-new.jpg'
        );
    });

    it('replaces a stale hero answer that arrived during poster recovery', async () => {
        let finishRecovery!: (result: typeof tvDetails) => void;
        enrichTv
            .mockImplementationOnce(
                () =>
                    new Promise<typeof tvDetails>((resolve) => {
                        finishRecovery = resolve;
                    })
            )
            .mockResolvedValueOnce({
                ...tvDetails,
                poster_path: '/synthetic-old.jpg',
            });
        const service = createService();
        const item = { title: 'Synthetic Series', type: 'series' } as const;
        const key = service.keyFor(item);
        const replacement = service.getExtras(item, null, key, {
            failedPosterUrls: [
                'https://image.tmdb.org/t/p/w500/synthetic-old.jpg',
            ],
        });
        expect((await service.getExtras(item))?.posterUrl).toContain(
            'synthetic-old.jpg'
        );
        finishRecovery(tvDetails);
        const recovered = await replacement;
        await Promise.resolve();
        expect(service.recoveredExtrasFor(key)).toBe(recovered);
    });

    it('publishes a new poster when an overlapping hero lookup misses first', async () => {
        let finishHero!: (result: null) => void;
        enrichTv
            .mockImplementationOnce(
                () =>
                    new Promise<null>((resolve) => {
                        finishHero = resolve;
                    })
            )
            .mockResolvedValueOnce(tvDetails);
        const service = createService();
        const item = { title: 'Synthetic Series', type: 'series' } as const;
        const key = service.keyFor(item);
        const hero = service.getExtras(item);
        const replacement = service.getExtras(item, null, key, {
            failedPosterUrls: [
                'https://image.tmdb.org/t/p/w500/synthetic-old.jpg',
            ],
        });
        finishHero(null);
        expect(await hero).toBeNull();
        const recovered = await replacement;
        await Promise.resolve();
        expect(recovered?.posterUrl).toContain('synthetic-series.jpg');
        expect(service.recoveredExtrasFor(key)).toBe(recovered);
    });

    it('refreshes posterless hero details on a poster retry', async () => {
        enrichTv.mockResolvedValueOnce({ ...tvDetails, poster_path: null });
        const service = createService();
        const item = { title: 'Synthetic Series', type: 'series' } as const;
        const key = service.keyFor(item);
        const first = await service.getExtras(item);
        expect(first?.posterUrl).toBeNull();
        expect(await service.getExtras(item)).toBe(first);
        expect(enrichTv).toHaveBeenCalledTimes(1);

        const refreshed = await service.getExtras(item, null, key, {
            retryMissingPoster: true,
        });
        expect(refreshed?.posterUrl).toContain('synthetic-series.jpg');
        expect(await service.getExtras(item)).toBe(refreshed);
        expect(enrichTv).toHaveBeenCalledTimes(2);
    });

    it('memoizes results per lookup identity', async () => {
        const service = createService();

        await service.getExtras({ title: 'The Boys', type: 'series' });
        await service.getExtras({ title: 'The Boys', type: 'series' });

        expect(enrichTv).toHaveBeenCalledTimes(1);
    });

    describe('stalker items', () => {
        it('queries with the year, original title and id the detail view used', async () => {
            // Without these the search runs on the title alone, and the
            // confidence gate rejects any title TMDB knows more than once.
            const service = createService();

            const extras = await service.getExtras(stalkerItem);

            expect(enrichMovie).not.toHaveBeenCalled();
            expect(enrichTv).toHaveBeenCalledWith({
                title: 'Холод (10 серий)',
                originalTitle: 'Kholod',
                tmdbId: 318354,
                year: 2026,
            });
            expect(extras?.backdropUrl).toContain('/serial.jpg');
        });

        it('uses a stored id for the lookup and stops retrying once it has one', async () => {
            // A Stalker `info.tmdb_id` is never a provider claim — its only
            // source is a match this app already gated, under this very
            // media type — so 'movie' is no longer the ambiguous default
            // the TV retry exists for.
            enrichMovie.mockResolvedValue(null);
            const service = createService();

            await service.getExtras(plainVodItem);

            expect(enrichMovie).toHaveBeenCalledWith(
                expect.objectContaining({ tmdbId: 603, year: 1999 })
            );
            expect(enrichTv).not.toHaveBeenCalled();
        });

        it('retries an id-less entry as TV, carrying no id across', async () => {
            // /movie/<tv id> resolves to an unrelated film, so the retry
            // never carries one — the case that can still reach it is an
            // entry whose media type nothing has confirmed.
            enrichMovie.mockResolvedValue(null);
            const service = createService();

            await service.getExtras({
                title: 'Холод',
                type: 'movie',
                stalker_item: {
                    id: '77',
                    category_id: 'vclub',
                    info: { name: 'Холод', releasedate: '2026' },
                },
            } as unknown as DashboardHeroTmdbItem);

            expect(enrichTv).toHaveBeenCalledWith(
                expect.objectContaining({ tmdbId: undefined, year: 2026 })
            );
        });

        it('does not retry a series as a movie', async () => {
            enrichTv.mockResolvedValue(null);
            const service = createService();

            await expect(service.getExtras(stalkerItem)).resolves.toBeNull();
            expect(enrichMovie).not.toHaveBeenCalled();
        });

        it('does not search for an entry that has no usable name', async () => {
            const service = createService();

            await expect(
                service.getExtras({
                    title: 'Unknown',
                    type: 'movie',
                    stalker_item: { id: '1' },
                } as unknown as DashboardHeroTmdbItem)
            ).resolves.toBeNull();
            expect(enrichMovie).not.toHaveBeenCalled();
            expect(enrichTv).not.toHaveBeenCalled();
        });

        it('keys same-titled items apart by the facts behind them', async () => {
            const service = createService();
            const remake = {
                ...stalkerItem,
                stalker_item: {
                    ...(stalkerItem.stalker_item as object),
                    info: {
                        name: 'Холод (10 серий)',
                        releasedate: '1984',
                    },
                },
            } as DashboardHeroTmdbItem;

            expect(service.keyFor(stalkerItem)).not.toBe(
                service.keyFor(remake)
            );

            await service.getExtras(stalkerItem);
            await service.getExtras(remake);

            expect(enrichTv).toHaveBeenCalledTimes(2);
        });
    });
});
