import { TestBed } from '@angular/core/testing';
import { ParentalLockService, PlaylistsService } from '@iptvnator/services';
import { of } from 'rxjs';
import { XtreamApiService } from '../services/xtream-api.service';
import { enrichPwaCatalogMetadata } from './pwa-content-metadata';
import { PwaXtreamDataSource } from './pwa-xtream-data-source';

describe('PWA cold VOD favorite actions', () => {
    const credentials = {
        serverUrl: 'http://demo.example',
        username: 'demo',
        password: 'demo',
    };
    const api = { getStreams: jest.fn() };
    let source: PwaXtreamDataSource;
    beforeEach(() => {
        localStorage.clear();
        api.getStreams.mockReset();
        TestBed.configureTestingModule({
            providers: [
                PwaXtreamDataSource,
                { provide: XtreamApiService, useValue: api },
                {
                    provide: PlaylistsService,
                    useValue: {
                        getPlaylistById: () =>
                            of({ _id: 'p1', title: 'Portal', ...credentials }),
                    },
                },
                {
                    provide: ParentalLockService,
                    useValue: {
                        active: () => false,
                        lockedXtreamIds: () => [],
                    },
                },
            ],
        });
        source = TestBed.inject(PwaXtreamDataSource);
    });
    afterEach(() => {
        jest.restoreAllMocks();
        localStorage.clear();
    });

    it.each([
        'alias',
        'sparse-alias',
        'explicit-year',
        'competing-title',
        'ambiguous-title',
    ])(
        'handles a first favorite with a different detail year and %s',
        async (variant) => {
            api.getStreams.mockResolvedValue([
                {
                    stream_id: 41,
                    name: 'Synthetic unrelated film',
                    category_id: '1',
                    tmdb_id: 300,
                },
                {
                    stream_id: 42,
                    name: 'Synthetic film',
                    category_id: '1',
                    tmdb_id: variant === 'sparse-alias' ? undefined : 100,
                    ...(variant === 'explicit-year'
                        ? { release_year: 2020 }
                        : { releaseDate: '2020-01-01' }),
                },
                ...(['competing-title', 'ambiguous-title'].includes(variant)
                    ? [
                          {
                              stream_id: 42,
                              name: 'Synthetic competing film',
                              category_id: '2',
                              tmdb_id: 200,
                              releaseDate: '2020-01-01',
                          },
                      ]
                    : []),
                ...(variant === 'ambiguous-title'
                    ? [
                          {
                              stream_id: 42,
                              name: 'Synthetic alternate film',
                              category_id: '3',
                              tmdb_id: 100,
                              release_year: 2019,
                          },
                      ]
                    : []),
            ]);
            await source.getContent('p1', credentials, 'movie');
            const saved = source.addFavorite(
                {
                    id: 42,
                    type: 'movie',
                    identity: { tmdbId: 100, releaseYear: 2021 },
                },
                'p1'
            );
            if (variant === 'explicit-year' || variant === 'ambiguous-title') {
                await expect(saved).rejects.toThrow(
                    'XTREAM_FAVORITE_SAVE_FAILED'
                );
                expect(await source.getFavorites('p1')).toEqual([]);
                return;
            }
            await saved;
            expect(await source.getFavorites('p1')).toEqual([
                expect.objectContaining({
                    xtream_id: 42,
                    title: 'Synthetic film',
                    tmdb_id: 100,
                    release_year: 2021,
                }),
            ]);
            if (variant === 'competing-title') {
                source.clearSessionCache('p1');
                await source.getContent('p1', credentials, 'movie');
                expect((await source.getFavorites('p1'))[0]).toMatchObject({
                    title: 'Synthetic film',
                    tmdb_id: 100,
                    release_year: 2021,
                    catalog_release_year: 2020,
                    catalog_status: 'present',
                });
            }
        }
    );

    it.each([false, true])(
        'saves the exact detail identity when a competing catalog row exists (reversed %s)',
        async (reversed) => {
            const matching = {
                stream_id: 42,
                name: 'Synthetic intended film',
                category_id: '1',
                tmdb_id: 100,
                releaseDate: '2021-01-01',
            };
            const conflicting = {
                ...matching,
                name: 'Synthetic other film',
                category_id: '2',
                tmdb_id: 200,
            };
            api.getStreams.mockResolvedValueOnce(
                reversed ? [conflicting, matching] : [matching, conflicting]
            );
            await source.getContent('p1', credentials, 'movie');
            const ref = {
                id: 42,
                type: 'movie' as const,
                identity: { tmdbId: 100, releaseYear: 2021 },
            };
            await source.addFavorite(ref, 'p1');
            expect((await source.getFavorites('p1'))[0]).toMatchObject({
                title: 'Synthetic intended film',
                tmdb_id: 100,
                release_year: 2021,
            });
            expect(await source.isFavorite(ref, 'p1')).toBe(true);
            expect(
                await source.getContentByXtreamId(42, 'p1', 'movie', {
                    tmdbId: 200,
                })
            ).toMatchObject({
                title: 'Synthetic other film',
                tmdb_id: 200,
                release_year: undefined,
            });

            source.clearSessionCache('p1');
            api.getStreams.mockResolvedValueOnce(
                reversed ? [matching, conflicting] : [conflicting, matching]
            );
            await source.getContent('p1', credentials, 'movie');
            expect((await source.getFavorites('p1'))[0]).toMatchObject({
                title: 'Synthetic intended film',
                category_id: '1',
                tmdb_id: 100,
                release_year: 2021,
                catalog_status: 'present',
            });
        }
    );

    it('saves a detail-confirmed replacement after removing the old favorite', async () => {
        const ref = { id: 42, type: 'movie' as const };
        api.getStreams.mockResolvedValueOnce([
            {
                stream_id: 42,
                name: 'Synthetic original film',
                category_id: '1',
                tmdb_id: 100,
                release_year: 2020,
            },
        ]);
        await source.getContent('p1', credentials, 'movie');
        await source.addFavorite(ref, 'p1');
        await source.addRecentItem(ref, 'p1');
        await source.removeFavorite(ref, 'p1');

        source.clearSessionCache('p1');
        api.getStreams.mockResolvedValueOnce([
            {
                stream_id: 42,
                name: 'Synthetic replacement film',
                category_id: '1',
                tmdb_id: 200,
                releaseDate: '2021-01-01',
            },
        ]);
        await source.getContent('p1', credentials, 'movie');
        const identity = { tmdbId: 200, releaseYear: 2021 };
        await source.setContentMetadataIfMissing(ref, 'p1', identity);
        await source.addFavorite({ ...ref, identity }, 'p1');
        expect((await source.getFavorites('p1'))[0]).toMatchObject({
            title: 'Synthetic replacement film',
            tmdb_id: 200,
            release_year: 2021,
        });
        expect((await source.getRecentItems('p1'))[0]).toMatchObject({
            title: 'Synthetic original film',
            tmdb_id: 100,
            release_year: 2020,
        });
    });

    it('can reopen independently played history when the catalog only supplies a date hint', async () => {
        api.getStreams.mockResolvedValue([
            {
                stream_id: 42,
                name: 'Synthetic catalog film',
                category_id: '1',
                releaseDate: '2020-01-01',
            },
        ]);
        await source.getContent('p1', credentials, 'movie');
        await source.addRecentItem({ id: 42, type: 'movie' }, 'p1', undefined, {
            title: 'Synthetic played film',
            tmdbId: 100,
            releaseYear: 2021,
        });
        expect(await source.getRecentItems('p1')).toEqual([
            expect.objectContaining({
                title: 'Synthetic played film',
                catalog_status: 'present',
                tmdb_id: 100,
                release_year: 2021,
            }),
        ]);
    });

    it.each([2021, 2020])(
        'protects an existing favorite after the provider reuses its ID (catalog date %s)',
        async (year) => {
            const ref = { id: 42, type: 'movie' as const };
            const row = {
                stream_id: 42,
                name: 'Synthetic original film',
                category_id: '1',
                releaseDate: `${year}-01-01`,
            };
            api.getStreams.mockResolvedValueOnce([row]);
            await source.getContent('p1', credentials, 'movie');
            await source.addFavorite(ref, 'p1');
            await source.setContentMetadataIfMissing(ref, 'p1', {
                tmdbId: 100,
                releaseYear: 2021,
            });
            expect(
                await source.getContentByXtreamId(42, 'p1', 'movie')
            ).toMatchObject({
                tmdb_id: 100,
                release_year: 2021,
                catalog_release_year: year,
            });

            source.clearSessionCache('p1');
            api.getStreams.mockResolvedValueOnce([
                { ...row, name: 'Synthetic replacement film', tmdb_id: 200 },
            ]);
            await source.getContent('p1', credentials, 'movie');
            expect((await source.getFavorites('p1'))[0]).toMatchObject({
                title: 'Synthetic original film',
                tmdb_id: 100,
                release_year: 2021,
                catalog_status: 'missing',
                catalog_missing_reason: 'identity_conflict',
            });
        }
    );

    it('keeps a competing catalog identity out of ordinary detail backfill', async () => {
        const ref = { id: 42, type: 'movie' as const };
        const original = {
            stream_id: 42,
            name: 'Synthetic original film',
            category_id: '1',
            tmdb_id: 100,
            releaseDate: '2020-01-01',
        };
        api.getStreams.mockResolvedValueOnce([
            original,
            {
                ...original,
                name: 'Synthetic competing film',
                category_id: '2',
                tmdb_id: 200,
            },
        ]);
        await source.getContent('p1', credentials, 'movie');
        await source.addFavorite({ ...ref, identity: { tmdbId: 100 } }, 'p1');
        await source.setContentMetadataIfMissing(ref, 'p1', {
            tmdbId: 100,
            releaseYear: 2021,
        });
        expect((await source.getFavorites('p1'))[0]).toMatchObject({
            title: 'Synthetic original film',
            tmdb_id: 100,
            release_year: undefined,
        });
        expect(
            await source.getContentByXtreamId(42, 'p1', 'movie', {
                tmdbId: 200,
            })
        ).toMatchObject({ tmdb_id: 200, release_year: undefined });
    });

    it('leaves catalog metadata unchanged when a detail patch has no usable fields', async () => {
        api.getStreams.mockResolvedValue([
            { stream_id: 42, name: 'Synthetic film', category_id: '1' },
        ]);
        await source.getContent('p1', credentials, 'movie');
        const catalog = await source.getContentByXtreamId(42, 'p1', 'movie');
        expect(catalog).not.toBeNull();
        if (!catalog) throw new Error('Synthetic film is missing');
        expect(
            enrichPwaCatalogMetadata(
                catalog,
                { tmdbId: 0, releaseYear: 0 },
                true
            )
        ).toBe(catalog);
        await source.setContentMetadataIfMissing(
            { id: 42, type: 'movie' },
            'p1',
            { tmdbId: 0, releaseYear: 0 }
        );
        expect(await source.getContentByXtreamId(42, 'p1', 'movie')).toBe(
            catalog
        );
    });

    it('requires confirmation to fill an explicit year from details when the row has only a date alias', async () => {
        api.getStreams.mockResolvedValue([
            {
                stream_id: 42,
                name: 'Synthetic film',
                category_id: '1',
                releaseDate: '2020-01-01',
            },
        ]);
        await source.getContent('p1', credentials, 'movie');
        const catalog = await source.getContentByXtreamId(42, 'p1', 'movie');
        if (!catalog) throw new Error('Synthetic film is missing');
        expect(enrichPwaCatalogMetadata(catalog, { releaseYear: 2021 })).toBe(
            catalog
        );
    });

    it('saves a favorite without rewriting independent Recent when history storage is full', async () => {
        api.getStreams.mockResolvedValue([
            { stream_id: 42, name: 'Duna', category_id: '2656' },
        ]);
        const recent = JSON.stringify({
            p1: [
                {
                    id: 'movie:42',
                    viewedAt: '2026-10-26T10:00:00Z',
                    collectionItem: {
                        xtream_id: 42,
                        type: 'movie',
                        title: 'Duna',
                    },
                },
            ],
        });
        localStorage.setItem('xtream-recent-items', recent);
        const set = localStorage.setItem.bind(localStorage);
        const writes = jest
            .spyOn(Storage.prototype, 'setItem')
            .mockImplementation((key, value) => {
                if (key === 'xtream-recent-items')
                    throw new DOMException(
                        'Storage full',
                        'QuotaExceededError'
                    );
                set(key, value);
            });
        const ref = {
            id: 42,
            type: 'movie' as const,
            identity: { tmdbId: 100, releaseYear: 2024 },
        };
        await source.addFavorite(ref, 'p1');
        expect(await source.isFavorite(ref, 'p1')).toBe(true);
        expect((await source.getFavorites('p1'))[0]).toMatchObject({
            tmdb_id: 100,
            release_year: 2024,
        });
        expect(localStorage.getItem('xtream-recent-items')).toBe(recent);
        expect(
            writes.mock.calls.some(([key]) => key === 'xtream-recent-items')
        ).toBe(false);
    });

    it.each([undefined, 100])(
        'hydrates the typed catalog before saving a new cold favorite (tmdb=%p)',
        async (tmdb_id) => {
            api.getStreams.mockResolvedValue([
                {
                    stream_id: 42,
                    name: 'Duna',
                    category_id: '2656',
                    container_extension: null,
                    tmdb_id,
                },
            ]);
            const ref = {
                id: 42,
                type: 'movie' as const,
                identity: { tmdbId: 100, releaseYear: 2024 },
            };
            await source.setContentMetadataIfMissing(ref, 'p1', ref.identity);
            expect(api.getStreams).not.toHaveBeenCalled();
            await source.addFavorite(ref, 'p1');
            expect(api.getStreams).toHaveBeenCalledTimes(1);
            expect(api.getStreams).toHaveBeenCalledWith(
                expect.objectContaining(credentials),
                'movie'
            );
            expect(await source.isFavorite(ref, 'p1')).toBe(true);
            expect((await source.getFavorites('p1'))[0]).toMatchObject({
                xtream_id: 42,
                type: 'movie',
                title: 'Duna',
                tmdb_id: 100,
                release_year: 2024,
            });
        }
    );

    it('applies detail identity when catalog hydration finishes after the initial backfill', async () => {
        api.getStreams.mockResolvedValue([
            {
                stream_id: 42,
                name: 'Duna',
                category_id: '2656',
                container_extension: null,
            },
        ]);
        const ref = {
            id: 42,
            type: 'movie' as const,
            identity: { tmdbId: 100 },
        };
        await source.setContentMetadataIfMissing(ref, 'p1', ref.identity);
        await source.getContent('p1', credentials, 'movie');
        await source.addFavorite(ref, 'p1');
        expect(await source.isFavorite(ref, 'p1')).toBe(true);
        expect((await source.getFavorites('p1'))[0]).toMatchObject({
            tmdb_id: 100,
        });
    });

    it.each([
        { items: [] },
        {
            items: [
                {
                    stream_id: 42,
                    name: 'Replacement',
                    category_id: '2656',
                    tmdb_id: 200,
                },
            ],
        },
    ])(
        'does not save absent or conflicting hydrated content %p',
        async ({ items }) => {
            api.getStreams.mockResolvedValue(items);
            const ref = {
                id: 42,
                type: 'movie' as const,
                identity: { tmdbId: 100 },
            };
            await expect(source.addFavorite(ref, 'p1')).rejects.toThrow();
            expect(await source.isFavorite(ref, 'p1')).toBe(false);
            expect(await source.getFavorites('p1')).toEqual([]);
        }
    );
});
