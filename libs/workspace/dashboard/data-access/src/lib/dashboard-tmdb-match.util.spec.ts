import type { TmdbEnrichmentService } from '@iptvnator/shared/tmdb-runtime';
import {
    DashboardTmdbMatchItem,
    dashboardTmdbMatchIdentity,
    dashboardTmdbMatchToken,
    resolveDashboardTmdbDetails,
} from './dashboard-tmdb-match.util';

describe('dashboard TMDB match choice', () => {
    const xtreamSeries = {
        title: 'Synthetic Show',
        type: 'series',
        source: 'xtream',
        playlist_id: 'pl-1',
        xtream_id: 77,
    } as DashboardTmdbMatchItem;
    const stalkerSeries = {
        title: 'Synthetic Serial',
        type: 'series',
        source: 'stalker',
        playlist_id: 'pl-2',
        stalker_item: {
            id: ' 900 ',
            category_id: 'series',
            info: { name: 'Synthetic Serial' },
        },
    } as unknown as DashboardTmdbMatchItem;
    const stalkerEmbeddedSeries = {
        title: 'Synthetic Vclub',
        type: 'movie',
        source: 'stalker',
        playlist_id: 'pl-2',
        stalker_item: {
            id: '901',
            category_id: '7',
            series: [1, 2],
            info: { name: 'Synthetic Vclub' },
        },
    } as unknown as DashboardTmdbMatchItem;

    describe('identity, as the detail views store it', () => {
        it('uses the Xtream catalog type and series id', () => {
            expect(dashboardTmdbMatchIdentity(xtreamSeries)).toEqual({
                provider: 'xtream',
                playlistId: 'pl-1',
                mediaType: 'tv',
                itemId: '77',
            });
        });

        it('uses an episode position’s parent and skips choices for an unknown parent', () => {
            const episode = {
                ...xtreamSeries,
                xtream_id: 501,
            };
            const position = {
                contentXtreamId: 501,
                contentType: 'episode' as const,
            };

            expect(
                dashboardTmdbMatchIdentity(episode, {
                    ...position,
                    seriesXtreamId: 77,
                })
            ).toEqual(expect.objectContaining({ itemId: '77' }));
            expect(
                dashboardTmdbMatchIdentity(episode, {
                    ...position,
                    contentXtreamId: 502,
                    seriesXtreamId: 77,
                })
            ).toEqual(expect.objectContaining({ itemId: '77' }));
            expect(dashboardTmdbMatchIdentity(episode, position)).toBeNull();
        });

        it('uses the Stalker entry id, media type and catalog', () => {
            expect(dashboardTmdbMatchIdentity(stalkerSeries)).toEqual({
                provider: 'stalker',
                playlistId: 'pl-2',
                mediaType: 'tv',
                itemId: '900',
                catalog: 'series',
            });
            // An embedded-VOD series lives in the VOD catalog as a show.
            expect(dashboardTmdbMatchIdentity(stalkerEmbeddedSeries)).toEqual(
                expect.objectContaining({ mediaType: 'tv', catalog: 'vod' })
            );
        });

        it.each([
            ['series', 'series_id', 'tv'],
            ['movie', 'movie_id', 'movie'],
        ] as const)(
            'uses the alternate ID of a saved Stalker %s',
            (type, field, mediaType) => {
                const item = {
                    ...stalkerSeries,
                    type,
                    stalker_item: {
                        [field]: ' 902 ',
                        favoriteContentType:
                            type === 'series' ? 'series' : 'vod',
                    },
                } as DashboardTmdbMatchItem;
                expect(dashboardTmdbMatchIdentity(item)).toMatchObject({
                    itemId: '902',
                    mediaType,
                });
                expect(
                    dashboardTmdbMatchIdentity({ ...item, stalker_item: {} })
                ).toBeNull();
            }
        );

        it.each([{ series: [1, 2] }, { is_series: '1' }])(
            'keeps the VOD catalog for untyped legacy rows with %j',
            (marker) => {
                const item = {
                    ...stalkerSeries,
                    stalker_item: { ...stalkerSeries.stalker_item, ...marker },
                };
                expect(dashboardTmdbMatchIdentity(item)).toMatchObject({
                    itemId: '900',
                    mediaType: 'tv',
                    catalog: 'vod',
                });
                const history = {
                    ...item,
                    stalker_item: {
                        ...item.stalker_item,
                        cmd: 'synthetic-provider-command',
                    },
                };
                expect(dashboardTmdbMatchIdentity(history)).toMatchObject({
                    itemId: '900',
                    mediaType: 'tv',
                    catalog: 'vod',
                });
            }
        );

        it.each(['series', 'vod'] as const)(
            'keeps the recorded %s catalog when the row has VOD series markers',
            (catalog) => {
                const item = {
                    ...stalkerSeries,
                    stalker_item: {
                        ...stalkerSeries.stalker_item,
                        favoriteContentType: catalog,
                        series: [1, 2],
                        is_series: true,
                    },
                };
                expect(dashboardTmdbMatchIdentity(item)).toMatchObject({
                    itemId: '900',
                    mediaType: 'tv',
                    catalog,
                });
            }
        );

        it('uses the movie key for a recorded VOD with a legacy series category', () => {
            const item = {
                ...stalkerSeries,
                stalker_item: {
                    ...stalkerSeries.stalker_item,
                    favoriteContentType: 'vod' as const,
                },
            };
            expect(dashboardTmdbMatchIdentity(item)).toMatchObject({
                itemId: '900',
                catalog: 'vod',
                mediaType: 'movie',
            });
        });

        it('has none for M3U, live or a row without its playlist', () => {
            expect(
                dashboardTmdbMatchIdentity({ ...xtreamSeries, source: 'm3u' })
            ).toBeNull();
            expect(
                dashboardTmdbMatchIdentity({ ...xtreamSeries, type: 'live' })
            ).toBeNull();
            expect(
                dashboardTmdbMatchIdentity({
                    ...xtreamSeries,
                    playlist_id: undefined,
                })
            ).toBeNull();
        });
    });

    describe('resolve', () => {
        let choice: unknown;
        let enrichMovie: jest.Mock;
        let enrichTv: jest.Mock;
        let enrichment: TmdbEnrichmentService;

        beforeEach(() => {
            choice = null;
            enrichMovie = jest.fn(async () => null);
            enrichTv = jest.fn(async () => ({ id: 5 }));
            enrichment = {
                enrichMovie,
                enrichTv,
                getDetailsForMatch: jest.fn(async () => ({ id: 5 })),
                getMatches: async () => ({ read: () => choice }),
            } as unknown as TmdbEnrichmentService;
        });

        it('loads the manual match under its own media type, once', async () => {
            choice = { mode: 'manual', tmdbId: 5, title: 'Synthetic' };

            const result = await resolveDashboardTmdbDetails(
                enrichment,
                stalkerEmbeddedSeries
            );

            expect(result?.details).toEqual({ id: 5 });
            expect(enrichMovie).not.toHaveBeenCalled();
            expect(enrichTv).not.toHaveBeenCalled();
            expect(enrichment.getDetailsForMatch).toHaveBeenCalledWith(
                'tv',
                5,
                undefined
            );
        });

        it('resolves to no TMDB data when the provider data was chosen', async () => {
            choice = { mode: 'provider' };

            const result = await resolveDashboardTmdbDetails(
                enrichment,
                stalkerEmbeddedSeries
            );

            expect(result).toEqual(expect.objectContaining({ details: null }));
            expect(enrichMovie).not.toHaveBeenCalled();
            expect(enrichTv).not.toHaveBeenCalled();
        });

        it('does not guess when a saved catalog choice cannot be read', async () => {
            jest.spyOn(enrichment, 'getMatches').mockResolvedValue(null);

            await expect(
                resolveDashboardTmdbDetails(enrichment, xtreamSeries)
            ).resolves.toBeNull();
            expect(enrichMovie).not.toHaveBeenCalled();
            expect(enrichTv).not.toHaveBeenCalled();
        });

        it('runs the automatic attempts without a choice', async () => {
            const result = await resolveDashboardTmdbDetails(
                enrichment,
                stalkerEmbeddedSeries
            );

            expect(result?.details).toEqual({ id: 5 });
            expect(enrichTv).toHaveBeenCalledWith(
                expect.not.objectContaining({
                    matchIdentity: expect.anything(),
                })
            );
        });

        it('preserves the confirmed identity on the history entry during a poster refresh', async () => {
            const failedPosterUrl =
                'https://image.tmdb.org/t/p/w500/synthetic.jpg';
            const item = {
                ...stalkerEmbeddedSeries,
                stalker_item: {
                    ...stalkerEmbeddedSeries.stalker_item,
                    info: {
                        name: 'Synthetic Series',
                        tmdb_id: 5,
                        tmdb_match_mode: 'automatic',
                    },
                },
            };
            const result = await resolveDashboardTmdbDetails(
                enrichment,
                item,
                undefined,
                undefined,
                undefined,
                { failedPosterUrls: [failedPosterUrl] }
            );
            expect(result?.details).toEqual({ id: 5 });
            expect(enrichTv).toHaveBeenCalledWith(
                expect.objectContaining({
                    confirmedTmdbId: 5,
                    failedPosterUrls: [failedPosterUrl],
                })
            );
        });

        it('uses a confirmed favorite ID only to replace the failed favorite poster', async () => {
            const url = 'https://image.tmdb.org/t/p/w500/synthetic.jpg';
            const item = {
                ...stalkerEmbeddedSeries,
                title: 'Unknown',
                stalker_item: {
                    ...stalkerEmbeddedSeries.stalker_item,
                    info: { name: 'Unknown' },
                    favoriteArtwork: {
                        url,
                        fillsCover: true,
                        tmdbMatch: {
                            mediaType: 'tv' as const,
                            tmdbId: 5,
                            mode: 'automatic' as const,
                            title: 'Synthetic Favorite',
                            originalTitle: 'Synthetic Original',
                            year: 2026,
                        },
                    },
                },
            };
            await expect(
                resolveDashboardTmdbDetails(enrichment, item)
            ).resolves.toBeNull();
            expect(enrichTv).not.toHaveBeenCalled();
            const recover = () =>
                resolveDashboardTmdbDetails(
                    enrichment,
                    item,
                    undefined,
                    undefined,
                    undefined,
                    { failedPosterUrls: [url], failedFavoritePosterUrl: url }
                );
            const result = await recover();
            expect(result?.details).toEqual({ id: 5 });
            expect(enrichTv).toHaveBeenCalledWith(
                expect.objectContaining({
                    confirmedTmdbId: 5,
                    title: 'Synthetic Favorite',
                    originalTitle: 'Synthetic Original',
                    year: 2026,
                })
            );
            expect(enrichMovie).not.toHaveBeenCalled();

            const olderHistory = {
                ...item,
                stalker_item: {
                    ...item.stalker_item,
                    info: {
                        name: 'Synthetic Series',
                        tmdb_id: 7,
                        tmdb_match_mode: 'automatic',
                    },
                },
            };
            await resolveDashboardTmdbDetails(
                enrichment,
                olderHistory,
                undefined,
                undefined,
                undefined,
                { failedPosterUrls: [url], failedFavoritePosterUrl: url }
            );
            expect(enrichTv).toHaveBeenLastCalledWith(
                expect.objectContaining({
                    confirmedTmdbId: 5,
                    title: 'Synthetic Series',
                    originalTitle: 'Synthetic Original',
                    year: 2026,
                })
            );

            choice = { mode: 'provider' };
            enrichTv.mockClear();
            await expect(recover()).resolves.toMatchObject({ details: null });
            expect(enrichTv).not.toHaveBeenCalled();
        });

        it('uses the original title when the saved Stalker name is a placeholder', async () => {
            const item = {
                ...stalkerEmbeddedSeries,
                stalker_item: {
                    ...stalkerEmbeddedSeries.stalker_item,
                    info: { name: 'Unknown', o_name: 'Synthetic Original' },
                },
            };
            await expect(
                resolveDashboardTmdbDetails(enrichment, item)
            ).resolves.toMatchObject({
                details: { id: 5 },
            });
            expect(enrichTv).toHaveBeenCalledWith(
                expect.objectContaining({ title: 'Synthetic Original' })
            );
        });

        it('keeps the saved Stalker match ID when a legacy title is a placeholder', async () => {
            const item = {
                ...stalkerEmbeddedSeries,
                stalker_item: {
                    ...stalkerEmbeddedSeries.stalker_item,
                    info: { name: 'Unknown', tmdb_id: 5 },
                },
            };
            await expect(
                resolveDashboardTmdbDetails(enrichment, item)
            ).resolves.toMatchObject({
                details: { id: 5 },
            });
            expect(enrichTv).toHaveBeenCalledWith(
                expect.objectContaining({ title: '', tmdbId: 5 })
            );
        });

        it('skips automatic matching for a restored Stalker placeholder', async () => {
            const item = {
                ...stalkerEmbeddedSeries,
                stalker_item: {
                    ...stalkerEmbeddedSeries.stalker_item,
                    info: {
                        name: 'Unknown',
                        tmdb_id: 42,
                        tmdb_match_mode: 'manual',
                        tmdb_provider_info: { name: 'Unknown' },
                    },
                },
            };
            await expect(
                resolveDashboardTmdbDetails(enrichment, item)
            ).resolves.toBeNull();
            expect(enrichMovie).not.toHaveBeenCalled();
            expect(enrichTv).not.toHaveBeenCalled();
        });
    });

    it('tokens the stored choice for cache keys', () => {
        const identity = dashboardTmdbMatchIdentity(xtreamSeries);
        const matches = (choice: unknown) =>
            ({ read: () => choice }) as unknown as Parameters<
                typeof dashboardTmdbMatchToken
            >[0];

        expect(dashboardTmdbMatchToken(null, identity)).toBe('');
        expect(
            dashboardTmdbMatchToken(
                matches({ mode: 'manual', tmdbId: 9, title: 'X' }),
                identity
            )
        ).toBe('manual:tv:9');
        expect(
            dashboardTmdbMatchToken(matches({ mode: 'provider' }), identity)
        ).toBe('provider');
    });
});
