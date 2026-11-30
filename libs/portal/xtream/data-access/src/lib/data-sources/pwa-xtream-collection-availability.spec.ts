import { TestBed } from '@angular/core/testing';
import { ParentalLockService, PlaylistsService } from '@iptvnator/services';
import { PwaXtreamBackupStorage } from '@iptvnator/services/pwa-xtream-backup-storage';
import {
    normalizeXtreamPendingRestoreState,
    XtreamPlaylistBackupEntry,
} from '@iptvnator/shared/interfaces';
import { of } from 'rxjs';
import { XtreamApiService } from '../services/xtream-api.service';
import { PwaXtreamDataSource } from './pwa-xtream-data-source';
import { XtreamContentItem } from './xtream-data-source.interface';

const types = ['live', 'movie', 'series'] as const;
const credentials = {
    serverUrl: 'http://localhost:3211',
    username: 'demo',
    password: 'test',
};

describe('PWA collection availability after catalog completion', () => {
    let source: PwaXtreamDataSource;
    const api = { getStreams: jest.fn().mockResolvedValue([]) };
    const catalogs = new Map<(typeof types)[number], XtreamContentItem[]>();
    const loadContent = async (
        playlistId: string,
        rows: XtreamContentItem[],
        type: (typeof types)[number]
    ) => {
        catalogs.set(type, rows);
        source.clearSessionCache(playlistId);
        // A refreshed source must retain every catalog this test already loaded.
        for (const [knownType, items] of catalogs) {
            api.getStreams.mockResolvedValueOnce(items);
            await source.getContent(playlistId, credentials, knownType);
        }
    };
    const reload = () => {
        catalogs.clear();
        TestBed.resetTestingModule();
        TestBed.configureTestingModule({
            providers: [
                PwaXtreamDataSource,
                {
                    provide: ParentalLockService,
                    useValue: {
                        active: () => false,
                        lockedXtreamIds: () => [],
                    },
                },
                { provide: XtreamApiService, useValue: api },
                {
                    provide: PlaylistsService,
                    useValue: {
                        getPlaylistById: () => of({ _id: 'p', ...credentials }),
                    },
                },
            ],
        });
        source = TestBed.inject(PwaXtreamDataSource);
    };
    beforeEach(() => {
        localStorage.clear();
        api.getStreams.mockClear();
        reload();
    });
    afterEach(() => {
        localStorage.clear();
        TestBed.resetTestingModule();
    });

    it.each([false, true])(
        'preserves saved detail years when catalog dates differ (conflicting duplicate %s)',
        async (competing) => {
            localStorage.setItem(
                'xtream-favorites',
                JSON.stringify({ p: ['series:42'] })
            );
            localStorage.setItem(
                'xtream-collection-items',
                JSON.stringify({
                    p: {
                        'series:42': {
                            id: 42,
                            xtream_id: 42,
                            type: 'series',
                            title: 'Synthetic saved series',
                            tmdb_id: 100,
                            release_year: 2021,
                        },
                    },
                })
            );
            const row = {
                series_id: 42,
                name: 'Synthetic catalog series',
                category_id: '2',
                tmdb: 100,
                releaseDate: '2020-01-01',
            };
            api.getStreams.mockResolvedValueOnce(
                competing ? [row, { ...row, tmdb: 200 }] : [row]
            );
            await source.getContent('p', credentials, 'series');
            expect((await source.getFavorites('p'))[0]).toMatchObject({
                title: 'Synthetic saved series',
                tmdb_id: 100,
                release_year: 2021,
                catalog_status: competing ? 'missing' : 'present',
                catalog_missing_reason: competing
                    ? 'identity_conflict'
                    : undefined,
            });
            for (const releaseYear of [2021, 2020, 2019])
                expect(
                    await source.isFavorite(
                        {
                            id: 42,
                            type: 'series',
                            identity: { tmdbId: 100, releaseYear },
                        },
                        'p'
                    )
                ).toBe(!competing && releaseYear !== 2019);
            await source.setContentMetadataIfMissing(
                { id: 42, type: 'series' },
                'p',
                { tmdbId: 100, backdropUrl: 'https://art.example/series.jpg' }
            );
            expect((await source.getFavorites('p'))[0]).toMatchObject({
                catalog_status: competing ? 'missing' : 'present',
                release_year: 2021,
            });
        }
    );

    it.each(['present', 'absent', 'identity_conflict'] as const)(
        'recognizes the recorded catalog date if the same TMDB film returns (%s)',
        async (status) => {
            localStorage.setItem(
                'xtream-favorites',
                JSON.stringify({ p: ['movie:42'] })
            );
            localStorage.setItem(
                'xtream-collection-items',
                JSON.stringify({
                    p: {
                        'movie:42': {
                            id: 42,
                            xtream_id: 42,
                            type: 'movie',
                            title: 'Synthetic saved film',
                            tmdb_id: 100,
                            release_year: 2021,
                            catalog_release_year: 2020,
                            catalog_status:
                                status === 'present' ? 'present' : 'missing',
                            catalog_missing_reason:
                                status === 'present' ? undefined : status,
                        },
                    },
                })
            );
            const film = {
                stream_id: 42,
                name: 'Synthetic catalog film',
                category_id: '1',
                tmdb_id: 100,
                releaseDate: '2020-01-01',
            };
            api.getStreams.mockResolvedValueOnce([
                film,
                { ...film, releaseDate: '2019-01-01', category_id: '2' },
                { ...film, tmdb_id: 200, category_id: '3' },
            ]);
            await source.getContent('p', credentials, 'movie');
            const saved = (await source.getFavorites('p'))[0];
            expect(saved).toMatchObject({
                tmdb_id: 100,
                release_year: 2021,
                catalog_release_year: 2020,
                catalog_status:
                    status === 'identity_conflict' ? 'missing' : 'present',
            });
            if (status !== 'identity_conflict')
                expect(saved.category_id).toBe('1');
        }
    );

    it.each(['unknown', 'missing'] as const)(
        'leaves a %s favorite unavailable when a different catalog date lacks matching TMDB evidence',
        async (catalogStatus) => {
            localStorage.setItem(
                'xtream-favorites',
                JSON.stringify({ p: ['movie:42'] })
            );
            localStorage.setItem(
                'xtream-collection-items',
                JSON.stringify({
                    p: {
                        'movie:42': {
                            id: 42,
                            xtream_id: 42,
                            type: 'movie',
                            title: 'Synthetic favorite',
                            category_id: '1',
                            release_year: 2021,
                            tmdb_id: 100,
                            catalog_status: catalogStatus,
                            ...(catalogStatus === 'missing' && {
                                catalog_missing_reason: 'absent',
                            }),
                        },
                    },
                })
            );
            api.getStreams.mockResolvedValueOnce([
                { stream_id: 42, category_id: '2', releaseDate: '2020-01-01' },
            ]);
            await source.getContent('p', credentials, 'movie');
            expect((await source.getFavorites('p'))[0]).toMatchObject({
                catalog_status: catalogStatus,
                category_id: '1',
                tmdb_id: 100,
                release_year: 2021,
            });
        }
    );

    it.each([false, true])(
        'restores an absent favorite from the duplicate with a matching TMDB ID (reversed %s)',
        async (reversed) => {
            localStorage.setItem(
                'xtream-favorites',
                JSON.stringify({ p: ['movie:42'] })
            );
            localStorage.setItem(
                'xtream-collection-items',
                JSON.stringify({
                    p: {
                        'movie:42': {
                            id: 42,
                            xtream_id: 42,
                            type: 'movie',
                            title: 'Synthetic favorite',
                            category_id: '1',
                            release_year: 2021,
                            tmdb_id: 100,
                            catalog_status: 'missing',
                            catalog_missing_reason: 'absent',
                        },
                    },
                })
            );
            const sparse = {
                stream_id: 42,
                category_id: '3',
                releaseDate: '2020-01-01',
            };
            const matching = { ...sparse, category_id: '2', tmdb: 100 };
            api.getStreams.mockResolvedValueOnce(
                reversed ? [sparse, matching] : [matching, sparse]
            );
            await source.getContent('p', credentials, 'movie');
            expect((await source.getFavorites('p'))[0]).toMatchObject({
                catalog_status: 'present',
                category_id: '2',
                tmdb_id: 100,
                release_year: 2021,
            });
        }
    );

    it('enriches a recent entry with no stored collection snapshot', async () => {
        localStorage.setItem(
            'xtream-recent-items',
            JSON.stringify({
                p: [{ id: 'series:42', viewedAt: '2026-10-01T12:00:00.000Z' }],
            })
        );
        api.getStreams.mockResolvedValueOnce([
            { series_id: 42, category_id: '2', name: 'Synthetic series' },
        ]);
        await source.getContent('p', credentials, 'series');
        const backdropUrl = 'https://art.example/series.jpg';
        await source.setContentMetadataIfMissing(
            { id: 42, type: 'series' },
            'p',
            { backdropUrl }
        );
        expect(
            JSON.parse(localStorage.getItem('xtream-recent-items') ?? '{}').p[0]
                .backdropUrl
        ).toBe(backdropUrl);
    });

    it.each(types)(
        'retains absent %s snapshots with missing status through reload and export',
        async (type) => {
            const key = `${type}:42`;
            const saved: XtreamContentItem = {
                id: 42,
                xtream_id: 42,
                type,
                title: 'Saved favorite',
                category_id: '1',
                rating: '',
                added: '',
                poster_url: 'saved.jpg',
                tmdb_id: 949,
                release_year: 1995,
                added_at: '2026-01-02',
                position: 3,
                catalog_status: 'present',
            };
            localStorage.setItem(
                'xtream-favorites',
                JSON.stringify({ p: [key] })
            );
            localStorage.setItem(
                'xtream-collection-items',
                JSON.stringify({ p: { [key]: saved } })
            );
            localStorage.setItem(
                'xtream-recent-items',
                JSON.stringify({
                    p: [
                        {
                            id: key,
                            viewedAt: '2026-01-03',
                            collectionItem: {
                                ...saved,
                                title: 'Viewed item',
                                tmdb_id: 950,
                            },
                        },
                    ],
                })
            );
            // A same-ID item of another type is not evidence for the saved item.
            const otherType = type === 'live' ? 'movie' : 'live';
            await loadContent(
                'p',
                [{ ...saved, type: otherType }],
                otherType
            );
            expect((await source.getFavorites('p'))[0].catalog_status).toBe(
                'present'
            );
            for (const missingType of types.filter(
                (entry) => entry !== otherType
            ))
                await loadContent('p', [], missingType);
            expect(await source.getFavorites('p')).toEqual([
                {
                    ...saved,
                    catalog_status: 'missing',
                    catalog_missing_reason: 'absent',
                },
            ]);
            expect(await source.isFavorite({ id: 42, type }, 'p')).toBe(true);
            expect((await source.getRecentItems('p'))[0]).toMatchObject({
                title: 'Viewed item',
                tmdb_id: 950,
                catalog_status: 'missing',
                viewed_at: '2026-01-03',
            });
            const requestsBeforeReload = api.getStreams.mock.calls.length;
            reload();
            expect((await source.getFavorites('p'))[0]).toEqual({
                ...saved,
                catalog_status: 'missing',
                catalog_missing_reason: 'absent',
            });
            expect((await source.getRecentItems('p'))[0]).toMatchObject({
                title: 'Viewed item',
                tmdb_id: 950,
                catalog_status: 'missing',
            });
            expect(api.getStreams).toHaveBeenCalledTimes(requestsBeforeReload);
            const backup = new PwaXtreamBackupStorage(localStorage).exportInto({
                exportedId: 'p',
                userState: {
                    favorites: [],
                    hiddenCategories: [],
                    recentlyViewed: [],
                    playbackPositions: [],
                },
            } as unknown as XtreamPlaylistBackupEntry);
            expect(backup.userState.favorites[0]).toMatchObject({
                addedAt: saved.added_at,
                position: 3,
                snapshot: {
                    title: saved.title,
                    tmdbId: 949,
                    releaseYear: 1995,
                },
            });
            // Presence without detail identity restores access, not presentation.
            await loadContent(
                'p',
                [
                    {
                        ...saved,
                        title: 'Sparse return',
                        poster_url: 'new.jpg',
                        tmdb_id: undefined,
                        release_year: undefined,
                    },
                ],
                type
            );
            for (const read of [
                () => source.getFavorites('p'),
                () => source.getRecentItems('p'),
            ])
                expect((await read())[0].catalog_status).toBe('present');
            expect((await source.getFavorites('p'))[0]).toMatchObject(saved);
            reload();
            expect((await source.getFavorites('p'))[0]).toMatchObject(saved);
            expect((await source.getRecentItems('p'))[0]).toMatchObject({
                title: 'Viewed item',
                tmdb_id: 950,
                catalog_status: 'present',
            });
            await loadContent(
                'p',
                [{ ...saved, title: 'Returned favorite' }],
                type
            );
            expect((await source.getFavorites('p'))[0]).toMatchObject({
                title: 'Returned favorite',
                catalog_status: 'present',
                added_at: saved.added_at,
                position: 3,
            });
            // The independent Recent identity still conflicts with the returning favorite.
            expect((await source.getRecentItems('p'))[0]).toMatchObject({
                title: 'Viewed item',
                tmdb_id: 950,
                catalog_status: 'missing',
            });
            await source.removeFavorite({ type, id: 42 }, 'p');
            expect(await source.getFavorites('p')).toEqual([]);
        }
    );

    it.each([false, true])(
        'keeps a known conflict blocked after absence and sparse return (legacy=%s)',
        async (legacy) => {
            const saved = {
                id: 42,
                xtream_id: 42,
                type: 'movie',
                title: 'Original',
                tmdb_id: 949,
                release_year: 1995,
            } as XtreamContentItem;
            localStorage.setItem(
                'xtream-favorites',
                JSON.stringify({ p: ['movie:42'] })
            );
            localStorage.setItem(
                'xtream-collection-items',
                JSON.stringify({
                    p: {
                        'movie:42': {
                            ...saved,
                            ...(legacy ? { catalog_status: 'missing' } : {}),
                        },
                    },
                })
            );
            if (!legacy) {
                await loadContent(
                    'p',
                    [{ ...saved, tmdb_id: 950 }],
                    'movie'
                );
                expect((await source.getFavorites('p'))[0].catalog_status).toBe(
                    'missing'
                );
            }
            for (const type of types) await loadContent('p', [], type);
            expect((await source.getFavorites('p'))[0].catalog_status).toBe(
                'missing'
            );
            const store = new PwaXtreamBackupStorage(localStorage);
            const backup = store.exportInto({
                exportedId: 'p',
                userState: {
                    favorites: [],
                    hiddenCategories: [],
                    recentlyViewed: [],
                    playbackPositions: [],
                },
            } as unknown as XtreamPlaylistBackupEntry);
            localStorage.clear();
            await store.restore('p', backup.userState, backup);
            reload();
            await loadContent(
                'p',
                [{ ...saved, tmdb_id: undefined }],
                'movie'
            );
            expect((await source.getFavorites('p'))[0]).toMatchObject({
                title: 'Original',
                catalog_status: 'missing',
            });
            await loadContent('p', [saved], 'movie');
            expect((await source.getFavorites('p'))[0].catalog_status).toBe(
                'present'
            );
        }
    );

    it.each([
        [949, 950, null],
        [950, 949, null],
        [null, 949, 950],
        [null, 950, 949],
    ])(
        'resolves each collection against its original identity with duplicate rows %p',
        async (...identities) => {
            const saved = {
                id: 42,
                xtream_id: 42,
                type: 'movie',
                title: 'Favorite',
                tmdb_id: 949,
                release_year: 1995,
                added_at: '2026-01-02',
                position: 3,
            } as XtreamContentItem;
            localStorage.setItem(
                'xtream-favorites',
                JSON.stringify({ p: ['movie:42'] })
            );
            localStorage.setItem(
                'xtream-collection-items',
                JSON.stringify({ p: { 'movie:42': saved } })
            );
            localStorage.setItem(
                'xtream-recent-items',
                JSON.stringify({
                    p: [
                        {
                            id: 'movie:42',
                            viewedAt: '2026-01-03',
                            collectionItem: {
                                ...saved,
                                title: 'Recent',
                                tmdb_id: 950,
                            },
                        },
                    ],
                })
            );
            await loadContent(
                'p',
                identities.map((id) => ({
                    ...saved,
                    title: `Catalog ${id}`,
                    tmdb_id: id,
                    category_id: String(id),
                })),
                'movie'
            );
            expect((await source.getFavorites('p'))[0]).toMatchObject({
                title: 'Catalog 949',
                tmdb_id: 949,
                category_id: '949',
                catalog_status: 'present',
                added_at: saved.added_at,
                position: 3,
            });
            expect((await source.getRecentItems('p'))[0]).toMatchObject({
                title: 'Catalog 950',
                tmdb_id: 950,
                category_id: '950',
                catalog_status: 'present',
                viewed_at: '2026-01-03',
            });
            reload();
            expect((await source.getFavorites('p'))[0].catalog_status).toBe(
                'present'
            );
            expect((await source.getRecentItems('p'))[0].catalog_status).toBe(
                'present'
            );
        }
    );

    it.each(['absent', 'identity_conflict', undefined])(
        'retains %p availability evidence through quota failure and entry-free retry',
        async (reason) => {
            const saved = {
                id: 42,
                xtream_id: 42,
                type: 'movie',
                title: 'Original',
                tmdb_id: 949,
                release_year: 1995,
                catalog_status: 'missing',
                catalog_missing_reason: reason,
            };
            localStorage.setItem(
                'xtream-favorites',
                JSON.stringify({ p: ['movie:42'] })
            );
            localStorage.setItem(
                'xtream-collection-items',
                JSON.stringify({ p: { 'movie:42': saved } })
            );
            const store = new PwaXtreamBackupStorage(localStorage);
            const archive = store.exportInto({
                exportedId: 'p',
                userState: {
                    favorites: [],
                    hiddenCategories: [],
                    recentlyViewed: [],
                    playbackPositions: [],
                },
            } as unknown as XtreamPlaylistBackupEntry);
            const pending = normalizeXtreamPendingRestoreState(
                JSON.parse(JSON.stringify(archive.userState))
            );
            localStorage.clear();
            const write = Storage.prototype.setItem;
            const failure = jest
                .spyOn(Storage.prototype, 'setItem')
                .mockImplementation(function (
                    this: Storage,
                    key: string,
                    value: string
                ) {
                    if (key === 'xtream-collection-items')
                        throw new DOMException('full', 'QuotaExceededError');
                    return write.call(this, key, value);
                });
            await expect(store.restore('p', pending, archive)).rejects.toThrow(
                'full'
            );
            failure.mockRestore();
            await source.restoreUserData('p', pending);
            reload();
            await loadContent(
                'p',
                [
                    {
                        ...saved,
                        tmdb_id: undefined,
                        release_year: undefined,
                        catalog_status: undefined,
                    } as XtreamContentItem,
                ],
                'movie'
            );
            expect((await source.getFavorites('p'))[0]).toMatchObject({
                title: 'Original',
                tmdb_id: 949,
                catalog_status: reason === 'absent' ? 'present' : 'missing',
            });
        }
    );

    it.each([false, true])(
        'keeps conflicts unavailable through stored aliases until identity returns (legacy=%s)',
        async (legacy) => {
            await source.restoreUserData('p', {
                favorites: [
                    {
                        contentType: 'movie',
                        xtreamId: 42,
                        snapshot: {
                            title: 'Original',
                            tmdbId: 100,
                            releaseYear: 1995,
                        },
                    },
                ],
                hiddenCategories: [],
                recentlyViewed: [],
                playbackPositions: [],
            });
            if (legacy) {
                const snapshots = JSON.parse(
                    localStorage.getItem('xtream-collection-items') ?? '{}'
                );
                snapshots.p[42] = snapshots.p['movie:42'];
                localStorage.setItem(
                    'xtream-collection-items',
                    JSON.stringify(snapshots)
                );
            }
            const returning = {
                id: 42,
                xtream_id: 42,
                type: 'movie',
                title: 'Returning',
                tmdb_id: 200,
                release_year: 1995,
            } as XtreamContentItem;
            await loadContent('p', [returning], 'movie');
            expect((await source.getFavorites('p'))[0]).toMatchObject({
                catalog_status: 'missing',
                title: 'Original',
            });
            reload();
            expect((await source.getFavorites('p'))[0]).toMatchObject({
                catalog_status: 'missing',
            });
            await loadContent(
                'p',
                [{ ...returning, tmdb_id: undefined }],
                'movie'
            );
            expect((await source.getFavorites('p'))[0]).toMatchObject({
                catalog_status: 'missing',
                title: 'Original',
            });
            await loadContent(
                'p',
                [{ ...returning, tmdb_id: 100 }],
                'movie'
            );
            expect((await source.getFavorites('p'))[0]).toMatchObject({
                catalog_status: 'present',
                title: 'Returning',
            });
        }
    );

    it('marks an absent legacy snapshot without prior status missing only after all types succeed', async () => {
        const saved = {
            id: 42,
            xtream_id: 42,
            type: 'movie',
            title: 'Legacy favorite',
        };
        localStorage.setItem('xtream-favorites', JSON.stringify({ p: [42] }));
        localStorage.setItem(
            'xtream-collection-items',
            JSON.stringify({ p: { 42: saved } })
        );
        await loadContent('p', [], 'movie');
        await loadContent('p', [], 'live');
        api.getStreams.mockRejectedValueOnce(new Error('Offline'));
        await expect(
            source.getContent('p', credentials, 'series')
        ).rejects.toThrow('Offline');
        expect(
            (await source.getFavorites('p'))[0].catalog_status
        ).toBeUndefined();
        await loadContent('p', [], 'series');
        expect((await source.getFavorites('p'))[0]).toMatchObject({
            title: saved.title,
            catalog_status: 'missing',
        });
    });
});
