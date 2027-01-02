import { TmdbMatchService } from '@iptvnator/shared/tmdb-runtime/match';
import type {
    TmdbEnrichmentService,
    TmdbSelectionQuery,
} from '@iptvnator/shared/tmdb-runtime';
import {
    enrichSerialSeasonWithTmdb,
    enrichSerialSelectionWithTmdb,
    enrichVodSelectionWithTmdb,
} from './xtream-tmdb-enrichment';

type SelectionRecord = { readonly [key: string]: unknown };

afterEach(() => localStorage.clear());

function createStore(initial: SelectionRecord | null) {
    let item = initial;
    return {
        selectedItem: jest.fn(() => item),
        setSelectedItem: jest.fn((next: SelectionRecord | null) => {
            item = next;
        }),
        /** Simulate the user navigating elsewhere mid-flight */
        replaceItem(next: SelectionRecord | null) {
            item = next;
        },
    };
}

function createEnrichment(overrides: Partial<TmdbEnrichmentService> = {}) {
    return {
        isEnabled: jest.fn(() => true),
        enrichMovie: jest.fn().mockResolvedValue(null),
        enrichTv: jest.fn().mockResolvedValue(null),
        getSeason: jest.fn().mockResolvedValue(null),
        ...overrides,
    } as unknown as TmdbEnrichmentService;
}

const vodItem = {
    stream_id: '42',
    info: {
        tmdb_id: 603,
        name: 'Synthetic Movie Alpha',
        o_name: 'Synthetic Movie Alpha',
        releasedate: '1999-03-31',
        plot: 'Provider plot',
        cast: '',
        actors: '',
        director: '',
        genre: '',
        description: '',
        movie_image: '',
        cover_big: '',
        backdrop_path: [],
        rating: 0,
    },
};

const serialItem = {
    series_id: '7',
    info: {
        name: 'Synthetic Series Alpha',
        plot: 'Provider plot',
        cast: '',
        director: '',
        genre: '',
        releaseDate: '2017-12-01',
        rating: '0',
        rating_5based: 0,
        cover: '',
        backdrop_path: [],
    },
};

describe('manual TMDB selection refresh', () => {
    it.each(['movie', 'tv'] as const)(
        'retains provider %s metadata when saved choices cannot load',
        async (mediaType) => {
            const item = mediaType === 'movie' ? vodItem : serialItem;
            const store = {
                ...createStore(item),
                currentPlaylist: () => ({ id: 'synthetic-source' }),
            };
            const enrichment = createEnrichment({
                getMatches: async () => null,
            });
            if (mediaType === 'movie')
                await enrichVodSelectionWithTmdb(store, enrichment, '42');
            else await enrichSerialSelectionWithTmdb(store, enrichment, '7');
            expect(store.selectedItem()).toBe(item);
            expect(enrichment.enrichMovie).not.toHaveBeenCalled();
            expect(enrichment.enrichTv).not.toHaveBeenCalled();
        }
    );
    it.each(['movie', 'tv'] as const)(
        'drops an obsolete %s selection while choice storage is loading',
        async (mediaType) => {
            const item = mediaType === 'movie' ? vodItem : serialItem;
            const store = {
                ...createStore(item),
                currentPlaylist: () => ({ id: 'synthetic-source' }),
            };
            let ready!: (matches: TmdbMatchService) => void;
            const enrichment = createEnrichment({
                getMatches: () =>
                    new Promise((resolve) => {
                        ready = resolve;
                    }),
            });
            const pending =
                mediaType === 'movie'
                    ? enrichVodSelectionWithTmdb(store, enrichment, '42')
                    : enrichSerialSelectionWithTmdb(store, enrichment, '7');
            store.replaceItem(null);
            ready(new TmdbMatchService());
            await pending;
            expect(enrichment.enrichMovie).not.toHaveBeenCalled();
            expect(enrichment.enrichTv).not.toHaveBeenCalled();
            expect(store.setSelectedItem).not.toHaveBeenCalled();
        }
    );

    it.each(['', '   '])(
        'applies explicit series matches when the provider title is blank: %s',
        async (name) => {
            const raw = { ...serialItem, info: { ...serialItem.info, name } };
            const store = {
                ...createStore(raw),
                currentPlaylist: () => ({ id: 'blank-title-source' }),
            };
            const matches = new TmdbMatchService();
            const identity = {
                provider: 'xtream' as const,
                playlistId: 'blank-title-source',
                mediaType: 'tv' as const,
                itemId: '7',
            };
            const enrichment = createEnrichment({
                getMatches: async () => matches,
                enrichTv: jest
                    .fn()
                    .mockResolvedValue({ id: 999, overview: 'Chosen plot' }),
            });
            await enrichSerialSelectionWithTmdb(store, enrichment, '7');
            expect(enrichment.enrichTv).not.toHaveBeenCalled();
            await matches.save(identity, {
                mode: 'manual',
                tmdbId: 999,
                title: 'Chosen show',
            });
            expect(store.selectedItem()?.['info']).toEqual(
                expect.objectContaining({
                    tmdb_id: 999,
                    plot: 'Chosen plot',
                })
            );
            store.replaceItem(raw);
            await enrichSerialSelectionWithTmdb(store, enrichment, '7');
            expect(store.selectedItem()?.['info']).toEqual(
                expect.objectContaining({ tmdb_id: 999 })
            );
            await matches.save(identity, null);
            expect(store.selectedItem()?.['info']).toEqual(raw.info);
            expect(enrichment.enrichTv).toHaveBeenCalledTimes(2);
        }
    );

    it('replaces movie metadata, restores the provider and re-enables automatic lookup', async () => {
        const store = {
            ...createStore(vodItem),
            currentPlaylist: () => ({ id: 'override-source' }),
        };
        const matches = new TmdbMatchService();
        const identity = {
            provider: 'xtream' as const,
            playlistId: 'override-source',
            mediaType: 'movie' as const,
            itemId: '42',
        };
        const enrichment = createEnrichment({
            getMatches: async () => matches,
            enrichMovie: jest.fn(async (query: TmdbSelectionQuery) => {
                const choice = matches.read(identity);
                if (choice?.mode === 'provider') return null;
                return {
                    id: choice?.mode === 'manual' ? choice.tmdbId : 603,
                    overview:
                        choice?.mode === 'manual'
                            ? 'Manual plot'
                            : 'Automatic plot',
                };
            }),
        });
        await enrichVodSelectionWithTmdb(store, enrichment, '42');
        expect((store.selectedItem()?.['info'] as { plot: string }).plot).toBe(
            'Automatic plot'
        );
        await matches.save(identity, {
            mode: 'manual',
            tmdbId: 999,
            title: 'Chosen movie',
        });
        expect((store.selectedItem()?.['info'] as { plot: string }).plot).toBe(
            'Manual plot'
        );
        await matches.save(identity, { mode: 'provider' });
        expect(store.selectedItem()?.['info']).toEqual(vodItem.info);
        expect(store.selectedItem()?.['stream_id']).toBe('42');
        await matches.save(identity, null);
        expect((store.selectedItem()?.['info'] as { plot: string }).plot).toBe(
            'Automatic plot'
        );
    });

    it('restores the original series episodes and clears metadata-season status', async () => {
        const episodes = { '1': [{ id: 'ep1', title: 'Provider episode' }] };
        const store = {
            ...createStore({ ...serialItem, episodes }),
            currentPlaylist: () => ({ id: 'override-source' }),
            resetTmdbSeasonMetadata: jest.fn(),
        };
        const matches = new TmdbMatchService();
        const identity = {
            provider: 'xtream' as const,
            playlistId: 'override-source',
            mediaType: 'tv' as const,
            itemId: '7',
        };
        const enrichment = createEnrichment({
            getMatches: async () => matches,
        });
        await enrichSerialSelectionWithTmdb(store, enrichment, '7');
        store.setSelectedItem({
            ...store.selectedItem(),
            episodes: { '1': [{ id: 'ep1', title: 'Wrong episode' }] },
            tmdb_season_overviews: { '1': 'Wrong season' },
        });
        await matches.save(identity, { mode: 'provider' });
        expect(store.selectedItem()?.['episodes']).toEqual(episodes);
        expect(store.selectedItem()?.['tmdb_season_overviews']).toBeUndefined();
        expect(store.resetTmdbSeasonMetadata).toHaveBeenCalledWith('7');
    });

    it('drops an automatic response arriving after the user chose provider-only', async () => {
        const store = {
            ...createStore(vodItem),
            currentPlaylist: () => ({ id: 'override-source' }),
        };
        const matches = new TmdbMatchService();
        const identity = {
            provider: 'xtream' as const,
            playlistId: 'override-source',
            mediaType: 'movie' as const,
            itemId: '42',
        };
        let finish: (details: { id: number; overview: string }) => void = () =>
            undefined;
        const enrichment = createEnrichment({
            getMatches: async () => matches,
            enrichMovie: jest
                .fn()
                .mockImplementationOnce(
                    () =>
                        new Promise((resolve) => {
                            finish = resolve;
                        })
                )
                .mockResolvedValue(null),
        });
        const pending = enrichVodSelectionWithTmdb(store, enrichment, '42');
        await Promise.resolve();
        expect(enrichment.enrichMovie).toHaveBeenCalledTimes(1);
        await matches.save(identity, { mode: 'provider' });
        finish({ id: 999, overview: 'Late wrong plot' });
        await pending;
        expect(store.selectedItem()?.['info']).toEqual(vodItem.info);
    });
});

describe('enrichVodSelectionWithTmdb', () => {
    it('does nothing when enrichment is disabled', async () => {
        const store = createStore(vodItem);
        const enrichment = createEnrichment({
            isEnabled: jest.fn(() => false),
        } as Partial<TmdbEnrichmentService>);

        await enrichVodSelectionWithTmdb(store, enrichment, '42');

        expect(enrichment.enrichMovie).not.toHaveBeenCalled();
        expect(store.setSelectedItem).not.toHaveBeenCalled();
    });

    it('skips when the selected item does not match the vod id', async () => {
        const store = createStore(vodItem);
        const enrichment = createEnrichment();

        await enrichVodSelectionWithTmdb(store, enrichment, '99');

        expect(enrichment.enrichMovie).not.toHaveBeenCalled();
    });

    it('merges TMDB details into the selected item', async () => {
        const store = createStore(vodItem);
        const enrichment = createEnrichment({
            enrichMovie: jest.fn().mockResolvedValue({
                id: 603,
                overview: 'TMDB overview',
                vote_average: 8.2,
                vote_count: 26000,
            }),
        } as Partial<TmdbEnrichmentService>);

        await enrichVodSelectionWithTmdb(store, enrichment, '42');

        expect(enrichment.enrichMovie).toHaveBeenCalledWith({
            tmdbId: 603,
            title: 'Synthetic Movie Alpha',
            originalTitle: 'Synthetic Movie Alpha',
            year: 1999,
        });
        expect(store.setSelectedItem).toHaveBeenCalledTimes(1);
        const updated = store.setSelectedItem.mock.calls[0][0] as {
            stream_id: string;
            info: { plot: string; rating: number };
        };
        expect(updated.stream_id).toBe('42');
        expect(updated.info.plot).toBe('TMDB overview');
        expect(updated.info.rating).toBe(8.2);
    });

    it('drops the result when the user navigated away mid-flight', async () => {
        const store = createStore(vodItem);
        const enrichment = createEnrichment({
            enrichMovie: jest.fn().mockImplementation(async () => {
                store.replaceItem({ stream_id: '99', info: {} });
                return { id: 603, overview: 'TMDB overview' };
            }),
        } as Partial<TmdbEnrichmentService>);

        await enrichVodSelectionWithTmdb(store, enrichment, '42');

        expect(store.setSelectedItem).not.toHaveBeenCalled();
    });

    it('drops a same-id result after its playlist request becomes stale', async () => {
        let isCurrentRequest = true;
        const store = createStore(vodItem);
        const enrichment = createEnrichment({
            enrichMovie: jest.fn().mockImplementation(async () => {
                isCurrentRequest = false;
                store.replaceItem({
                    ...vodItem,
                    info: {
                        ...vodItem.info,
                        name: 'Movie from playlist B',
                        plot: 'Playlist B plot',
                    },
                });
                return { id: 603, overview: 'Playlist A TMDB overview' };
            }),
        } as Partial<TmdbEnrichmentService>);

        await enrichVodSelectionWithTmdb(
            store,
            enrichment,
            '42',
            () => isCurrentRequest
        );

        expect(store.setSelectedItem).not.toHaveBeenCalled();
        expect(store.selectedItem()?.['info']).toEqual(
            expect.objectContaining({ plot: 'Playlist B plot' })
        );
    });

    it('keeps provider data when no confident match was found', async () => {
        const store = createStore(vodItem);
        const enrichment = createEnrichment();

        await enrichVodSelectionWithTmdb(store, enrichment, '42');

        expect(store.setSelectedItem).not.toHaveBeenCalled();
    });
});

describe('enrichSerialSelectionWithTmdb', () => {
    it('merges TMDB tv details into the selected series', async () => {
        const store = createStore(serialItem);
        const enrichment = createEnrichment({
            enrichTv: jest.fn().mockResolvedValue({
                id: 70523,
                overview: 'TMDB tv overview',
            }),
        } as Partial<TmdbEnrichmentService>);

        await enrichSerialSelectionWithTmdb(store, enrichment, '7');

        expect(enrichment.enrichTv).toHaveBeenCalledWith({
            title: 'Synthetic Series Alpha',
            year: 2017,
        });
        const updated = store.setSelectedItem.mock.calls[0][0] as {
            series_id: string;
            info: { plot: string };
        };
        expect(updated.series_id).toBe('7');
        expect(updated.info.plot).toBe('TMDB tv overview');
    });

    it.each([
        ['the named season', { '1': [] }, 'season-4.jpg'],
        ['the show when it holds several', { '1': [], '2': [] }, 'show.jpg'],
    ])('uses the poster of %s', async (_case, episodes, poster) => {
        const store = createStore({
            ...serialItem,
            info: { ...serialItem.info, name: 'Synthetic Series S04' },
            episodes,
        });
        const enrichment = createEnrichment({
            enrichTv: jest.fn().mockResolvedValue({
                id: 70523,
                poster_path: '/show.jpg',
                seasons: [{ season_number: 4, poster_path: '/season-4.jpg' }],
            }),
        } as Partial<TmdbEnrichmentService>);

        await enrichSerialSelectionWithTmdb(store, enrichment, '7');

        const updated = store.setSelectedItem.mock.calls[0][0] as {
            info: { cover: string };
        };
        expect(updated.info.cover).toBe(
            `https://image.tmdb.org/t/p/w500/${poster}`
        );
    });

    it('skips series items without provider info', async () => {
        const store = createStore({ series_id: '7', info: [] });
        const enrichment = createEnrichment();

        await enrichSerialSelectionWithTmdb(store, enrichment, '7');

        expect(enrichment.enrichTv).not.toHaveBeenCalled();
    });

    it('drops a same-id result after its playlist request becomes stale', async () => {
        let isCurrentRequest = true;
        const store = createStore(serialItem);
        const enrichment = createEnrichment({
            enrichTv: jest.fn().mockImplementation(async () => {
                isCurrentRequest = false;
                store.replaceItem({
                    ...serialItem,
                    info: {
                        ...serialItem.info,
                        name: 'Synthetic Series Alpha',
                        plot: 'Playlist B plot',
                    },
                });
                return { id: 70523, overview: 'Playlist A TMDB overview' };
            }),
        } as Partial<TmdbEnrichmentService>);

        await enrichSerialSelectionWithTmdb(
            store,
            enrichment,
            '7',
            () => isCurrentRequest
        );

        expect(store.setSelectedItem).not.toHaveBeenCalled();
        expect(store.selectedItem()?.['info']).toEqual(
            expect.objectContaining({ plot: 'Playlist B plot' })
        );
    });
});

describe('enrichSerialSeasonWithTmdb', () => {
    function seasonSliceItem(
        name: string,
        episodes: Record<string, { episode_num: number; season: number }[]>
    ) {
        return {
            series_id: '7',
            info: { ...serialItem.info, name, tmdb_id: 82856 },
            episodes: Object.fromEntries(
                Object.entries(episodes).map(([key, list]) => [
                    key,
                    list.map((episode) => ({
                        id: `${key}-${episode.episode_num}`,
                        title: `Episode ${episode.episode_num}`,
                        ...episode,
                    })),
                ])
            ),
        };
    }

    it.each(['provider', 'manual'] as const)(
        'skips the provider season while the saved choice is %s',
        async (mode) => {
            const store = {
                ...createStore(
                    seasonSliceItem('Synthetic Series Alpha', {
                        '1': [{ episode_num: 1, season: 1 }],
                    })
                ),
                currentPlaylist: () => ({ id: 'season-source' }),
            };
            const matches = new TmdbMatchService();
            await matches.save(
                {
                    provider: 'xtream',
                    playlistId: 'season-source',
                    mediaType: 'tv',
                    itemId: '7',
                },
                mode === 'provider'
                    ? { mode }
                    : { mode, tmdbId: 999, title: 'Other show' }
            );
            const enrichment = createEnrichment({
                getMatches: async () => matches,
            });
            await enrichSerialSeasonWithTmdb(store, enrichment, '1');
            expect(enrichment.getSeason).not.toHaveBeenCalled();
            expect(store.setSelectedItem).not.toHaveBeenCalled();
        }
    );

    it.each(['provider', 'manual', 'auto'] as const)(
        'drops an in-flight season after choosing %s even if the TMDB ID is unchanged',
        async (mode) => {
            const store = {
                ...createStore(
                    seasonSliceItem('Synthetic Series Alpha', {
                        '1': [{ episode_num: 1, season: 1 }],
                    })
                ),
                currentPlaylist: () => ({ id: 'season-source' }),
            };
            const matches = new TmdbMatchService();
            let finish!: (value: { overview: string; episodes: [] }) => void;
            const enrichment = createEnrichment({
                getMatches: async () => matches,
                getSeason: jest.fn(
                    () =>
                        new Promise((resolve) => {
                            finish = resolve;
                        })
                ),
            });
            const pending = enrichSerialSeasonWithTmdb(store, enrichment, '1');
            await Promise.resolve();
            expect(enrichment.getSeason).toHaveBeenCalledTimes(1);
            await matches.save(
                {
                    provider: 'xtream',
                    playlistId: 'season-source',
                    mediaType: 'tv',
                    itemId: '7',
                },
                mode === 'auto'
                    ? null
                    : mode === 'provider'
                      ? { mode }
                      : { mode, tmdbId: 82856, title: 'Synthetic Series Alpha' }
            );
            finish({ overview: 'Stale season', episodes: [] });
            await pending;
            expect(store.setSelectedItem).not.toHaveBeenCalled();
        }
    );

    it('fetches the title-marked season for a renumbered single-season slice', async () => {
        const store = createStore(
            seasonSliceItem('Synthetic Series Alpha (2 season)', {
                '1': [{ episode_num: 1, season: 1 }],
            })
        );
        const enrichment = createEnrichment({
            getSeason: jest.fn().mockResolvedValue({
                episodes: [{ episode_number: 1, name: 'The Marshal' }],
            }),
        } as Partial<TmdbEnrichmentService>);

        await enrichSerialSeasonWithTmdb(store, enrichment, '1');

        expect(enrichment.getSeason).toHaveBeenCalledWith(82856, 2);
        const updated = store.setSelectedItem.mock.calls[0][0] as {
            episodes: Record<string, { title: string }[]>;
        };
        expect(updated.episodes['1'][0].title).toBe('The Marshal');
    });

    it('keeps provider numbering for multi-season items despite a marker', async () => {
        const store = createStore(
            seasonSliceItem('Synthetic Series Alpha (2 season)', {
                '1': [{ episode_num: 1, season: 1 }],
                '2': [{ episode_num: 1, season: 2 }],
            })
        );
        const enrichment = createEnrichment();

        await enrichSerialSeasonWithTmdb(store, enrichment, '1');

        expect(enrichment.getSeason).toHaveBeenCalledWith(82856, 1);
    });

    it('keeps provider numbering when the title has no marker', async () => {
        const store = createStore(
            seasonSliceItem('Synthetic Series Alpha', {
                '1': [{ episode_num: 1, season: 1 }],
            })
        );
        const enrichment = createEnrichment();

        await enrichSerialSeasonWithTmdb(store, enrichment, '1');

        expect(enrichment.getSeason).toHaveBeenCalledWith(82856, 1);
    });

    it('stores the TMDB season overview for the description fallback', async () => {
        const store = createStore(
            seasonSliceItem('Synthetic Series Alpha', {
                '1': [{ episode_num: 1, season: 1 }],
            })
        );
        const enrichment = createEnrichment({
            getSeason: jest.fn().mockResolvedValue({
                overview: 'Synthetic Series Alpha and the Child continue.',
                episodes: [{ episode_number: 1, name: 'The Marshal' }],
            }),
        } as Partial<TmdbEnrichmentService>);

        await enrichSerialSeasonWithTmdb(store, enrichment, '1');

        const updated = store.setSelectedItem.mock.calls[0][0] as {
            episodes: Record<string, { title: string }[]>;
            tmdb_season_overviews: Record<string, string>;
        };
        expect(updated.episodes['1'][0].title).toBe('The Marshal');
        expect(updated.tmdb_season_overviews).toEqual({
            '1': 'Synthetic Series Alpha and the Child continue.',
        });
    });

    it('patches only the overview when TMDB returns no episodes', async () => {
        const store = createStore(
            seasonSliceItem('Synthetic Series Alpha', {
                '1': [{ episode_num: 1, season: 1 }],
            })
        );
        const enrichment = createEnrichment({
            getSeason: jest.fn().mockResolvedValue({
                overview: 'Season overview only.',
                episodes: [],
            }),
        } as Partial<TmdbEnrichmentService>);

        await enrichSerialSeasonWithTmdb(store, enrichment, '1');

        const updated = store.setSelectedItem.mock.calls[0][0] as {
            episodes: Record<string, { title: string }[]>;
            tmdb_season_overviews: Record<string, string>;
        };
        expect(updated.episodes['1'][0].title).toBe('Episode 1');
        expect(updated.tmdb_season_overviews).toEqual({
            '1': 'Season overview only.',
        });
    });

    it('converges: a repeat cache-served run does not rewrite the selection', async () => {
        const store = createStore(
            seasonSliceItem('Synthetic Series Alpha', {
                '1': [{ episode_num: 1, season: 1 }],
            })
        );
        const enrichment = createEnrichment({
            getSeason: jest.fn().mockResolvedValue({
                overview: 'Season overview.',
                episodes: [{ episode_number: 1, name: 'The Marshal' }],
            }),
        } as Partial<TmdbEnrichmentService>);

        await enrichSerialSeasonWithTmdb(store, enrichment, '1');
        expect(store.setSelectedItem).toHaveBeenCalledTimes(1);

        // The selection effect re-fires after every write; the second run
        // sees already-merged data and must not write again.
        await enrichSerialSeasonWithTmdb(store, enrichment, '1');
        expect(store.setSelectedItem).toHaveBeenCalledTimes(1);
    });

    it('stores the TMDB season poster as a full w342 URL beside the overview', async () => {
        const store = createStore(
            seasonSliceItem('Synthetic Series Alpha', {
                '1': [{ episode_num: 1, season: 1 }],
            })
        );
        const enrichment = createEnrichment({
            getSeason: jest.fn().mockResolvedValue({
                overview: 'Season overview.',
                poster_path: '/season-one.jpg',
                episodes: [{ episode_number: 1, name: 'The Marshal' }],
            }),
        } as Partial<TmdbEnrichmentService>);

        await enrichSerialSeasonWithTmdb(store, enrichment, '1');

        const updated = store.setSelectedItem.mock.calls[0][0] as {
            tmdb_season_posters: Record<string, string>;
        };
        expect(updated.tmdb_season_posters).toEqual({
            '1': 'https://image.tmdb.org/t/p/w342/season-one.jpg',
        });
    });

    it('patches only the poster when TMDB returns neither episodes nor overview', async () => {
        const store = createStore(
            seasonSliceItem('Synthetic Series Alpha', {
                '1': [{ episode_num: 1, season: 1 }],
            })
        );
        const enrichment = createEnrichment({
            getSeason: jest.fn().mockResolvedValue({
                poster_path: '/season-one.jpg',
                episodes: [],
            }),
        } as Partial<TmdbEnrichmentService>);

        await enrichSerialSeasonWithTmdb(store, enrichment, '1');

        expect(store.setSelectedItem).toHaveBeenCalledTimes(1);
        const updated = store.setSelectedItem.mock.calls[0][0] as {
            episodes: Record<string, { title: string }[]>;
            tmdb_season_overviews?: Record<string, string>;
            tmdb_season_posters: Record<string, string>;
        };
        expect(updated.episodes['1'][0].title).toBe('Episode 1');
        expect(updated.tmdb_season_overviews).toBeUndefined();
        expect(updated.tmdb_season_posters).toEqual({
            '1': 'https://image.tmdb.org/t/p/w342/season-one.jpg',
        });

        // Convergence: the same cache-served poster writes nothing again.
        await enrichSerialSeasonWithTmdb(store, enrichment, '1');
        expect(store.setSelectedItem).toHaveBeenCalledTimes(1);
    });

    it('does not store a season poster when TMDB has none', async () => {
        const store = createStore(
            seasonSliceItem('Synthetic Series Alpha', {
                '1': [{ episode_num: 1, season: 1 }],
            })
        );
        const enrichment = createEnrichment({
            getSeason: jest.fn().mockResolvedValue({
                overview: 'Season overview.',
                poster_path: null,
                episodes: [],
            }),
        } as Partial<TmdbEnrichmentService>);

        await enrichSerialSeasonWithTmdb(store, enrichment, '1');

        const updated = store.setSelectedItem.mock.calls[0][0] as {
            tmdb_season_posters?: Record<string, string>;
        };
        expect(updated.tmdb_season_posters).toBeUndefined();
    });

    it('does not store a blank TMDB season overview', async () => {
        const store = createStore(
            seasonSliceItem('Synthetic Series Alpha', {
                '1': [{ episode_num: 1, season: 1 }],
            })
        );
        const enrichment = createEnrichment({
            getSeason: jest.fn().mockResolvedValue({
                overview: '   ',
                episodes: [{ episode_number: 1, name: 'The Marshal' }],
            }),
        } as Partial<TmdbEnrichmentService>);

        await enrichSerialSeasonWithTmdb(store, enrichment, '1');

        const updated = store.setSelectedItem.mock.calls[0][0] as {
            tmdb_season_overviews?: Record<string, string>;
        };
        expect(updated.tmdb_season_overviews).toBeUndefined();
    });

    it('drops a same-id season result after its playlist becomes stale', async () => {
        let isCurrentPlaylist = true;
        const store = createStore(
            seasonSliceItem('Synthetic Series Alpha', {
                '1': [{ episode_num: 1, season: 1 }],
            })
        );
        const enrichment = createEnrichment({
            getSeason: jest.fn().mockImplementation(async () => {
                isCurrentPlaylist = false;
                store.replaceItem(
                    seasonSliceItem('Synthetic Series Alpha', {
                        '1': [{ episode_num: 1, season: 1 }],
                    })
                );
                return {
                    episodes: [
                        { episode_number: 1, name: 'Playlist A episode' },
                    ],
                };
            }),
        } as Partial<TmdbEnrichmentService>);

        await enrichSerialSeasonWithTmdb(
            store,
            enrichment,
            '1',
            () => isCurrentPlaylist
        );

        expect(store.setSelectedItem).not.toHaveBeenCalled();
        expect(
            (
                store.selectedItem()?.['episodes'] as Record<
                    string,
                    { title: string }[]
                >
            )['1'][0].title
        ).toBe('Episode 1');
    });
});

describe('TMDB merge failures', () => {
    it.each(['movie', 'tv'] as const)(
        'keeps provider %s data and logs under the TMDB scope when the merge throws',
        async (mediaType) => {
            const warn = jest
                .spyOn(console, 'warn')
                .mockImplementation(() => undefined);
            const store = createStore(
                mediaType === 'movie' ? vodItem : serialItem
            );
            store.setSelectedItem.mockImplementation(() => {
                throw new Error('synthetic merge failure');
            });
            const details = {
                id: 603,
                overview: 'TMDB overview',
                vote_average: 8.2,
                vote_count: 26000,
            };
            const enrichment = createEnrichment({
                enrichMovie: jest.fn().mockResolvedValue(details),
                enrichTv: jest.fn().mockResolvedValue(details),
            } as Partial<TmdbEnrichmentService>);

            if (mediaType === 'movie') {
                await enrichVodSelectionWithTmdb(store, enrichment, '42');
            } else {
                await enrichSerialSelectionWithTmdb(store, enrichment, '7');
            }

            expect(store.selectedItem()).toBe(
                mediaType === 'movie' ? vodItem : serialItem
            );
            expect(warn).toHaveBeenCalledWith(
                '[TMDB]',
                mediaType === 'movie'
                    ? 'VOD merge failed:'
                    : 'series merge failed:',
                expect.objectContaining({ message: 'synthetic merge failure' })
            );
            warn.mockRestore();
        }
    );
});
