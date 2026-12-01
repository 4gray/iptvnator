import { setActivePersonalScope } from '@iptvnator/services/profiles/active-scope';
import { TestBed } from '@angular/core/testing';
import { Store } from '@ngrx/store';
import { of } from 'rxjs';
import {
    DatabaseService,
    PlaylistsService,
    RuntimeCapabilitiesService,
    SourceActivityService,
} from '@iptvnator/services';
import { HISTORY_PLAYLIST_BRIDGE } from '@iptvnator/services/history-events';
import {
    CONNECTION_KEY,
    prepareSourceConnection,
} from '@iptvnator/services/source-sync/connection';
import {
    Channel,
    M3uRecentlyViewedItem,
    Playlist,
    PlaylistMeta,
} from '@iptvnator/shared/interfaces';
import { UnifiedCollectionItem } from '@iptvnator/portal/shared/util';
import { XTREAM_DATA_SOURCE } from '@iptvnator/portal/xtream/data-access';
import { UnifiedRecentDataService } from './unified-recent-data.service';

describe('UnifiedRecentDataService', () => {
    let service: UnifiedRecentDataService;
    let store: { select: jest.Mock; dispatch: jest.Mock };
    let playlistsService: {
        getPlaylistById: jest.Mock;
        addM3uRecentlyViewed: jest.Mock;
        removeFromM3uRecentlyViewed: jest.Mock;
        removeFromPortalRecentlyViewed: jest.Mock;
        removeFromPlaylistRecentlyViewedBatch: jest.Mock;
        clearPlaylistRecentlyViewed: jest.Mock;
        getAllPlaylists: jest.Mock;
    };
    let dbService: {
        getGlobalRecentlyViewed: jest.Mock;
        getRecentItems: jest.Mock;
        removeRecentItem: jest.Mock;
        removeRecentItemsBatch: jest.Mock;
        clearPlaylistRecentItems: jest.Mock;
        clearGlobalRecentlyViewed: jest.Mock;
        addRecentItem: jest.Mock;
        getContentByXtreamId: jest.Mock;
    };
    let xtreamDataSource: {
        addRecentItem: jest.Mock;
        clearRecentItems: jest.Mock;
        getContentByXtreamId: jest.Mock;
        getRecentItems: jest.Mock;
        removeRecentItem: jest.Mock;
        supportsPortableHistory: jest.Mock;
    };

    const playlistMeta = {
        _id: 'm3u-1',
        title: 'M3U List',
        count: 0,
        importDate: '2026-01-01T00:00:00.000Z',
        autoRefresh: false,
        recentlyViewed: [
            {
                source: 'm3u',
                id: 'https://example.com/2.m3u8',
                url: 'https://example.com/2.m3u8',
                title: 'Recent Channel',
                channel_id: 'channel-2',
                tvg_id: 'recent-two',
                category_id: 'live',
                added_at: '2026-03-26T11:00:00.000Z',
            },
        ],
    } satisfies PlaylistMeta;

    const channels: Channel[] = [
        {
            id: 'channel-1',
            name: 'Channel One',
            url: 'https://example.com/1.m3u8',
            group: { title: 'News' },
            tvg: {
                id: 'one',
                name: 'Channel One',
                url: '',
                logo: 'one.png',
                rec: '',
            },
            http: { referrer: '', 'user-agent': '', origin: '' },
            radio: 'false',
            epgParams: '',
        },
        {
            id: 'channel-2',
            name: 'Channel Two',
            url: 'https://example.com/2.m3u8',
            group: { title: 'Sports' },
            tvg: {
                id: '',
                name: 'Channel Two',
                url: '',
                logo: 'two.png',
                rec: '',
            },
            http: { referrer: '', 'user-agent': '', origin: '' },
            radio: 'true',
            epgParams: '',
        },
    ];

    const createPortalActivityElectronApi = (): Window['electron'] =>
        ({
            dbGetPlaylist: jest.fn(),
            dbRestoreXtreamFavorites: jest.fn(),
            dbGetRecentlyViewed: jest.fn(),
            dbClearRecentlyViewed: jest.fn(),
            dbGetAllGlobalFavorites: jest.fn(),
            dbGetGlobalRecentlyAdded: jest.fn(),
            dbAddFavorite: jest.fn(),
            dbRemoveFavorite: jest.fn(),
            dbGetFavorites: jest.fn(),
            dbReorderGlobalFavorites: jest.fn(),
            dbGetRecentItems: jest.fn(),
            dbAddRecentItem: jest.fn(),
            dbClearPlaylistRecentItems: jest.fn(),
            dbRemoveRecentItem: jest.fn(),
            dbRemoveRecentItemsBatch: jest.fn(),
            dbGetContentByXtreamId: jest.fn(),
        }) as unknown as Window['electron'];

    beforeEach(() => {
        Object.defineProperty(window, 'electron', {
            value: createPortalActivityElectronApi(),
            configurable: true,
        });
        store = {
            select: jest.fn(() => of([playlistMeta])),
            dispatch: jest.fn(),
        };
        playlistsService = {
            getPlaylistById: jest.fn().mockReturnValue(
                of({
                    _id: 'm3u-1',
                    playlist: { items: channels },
                } satisfies Partial<Playlist>)
            ),
            addM3uRecentlyViewed: jest.fn().mockReturnValue(
                of({
                    recentlyViewed: [
                        {
                            source: 'm3u',
                            id: 'https://example.com/1.m3u8',
                            url: 'https://example.com/1.m3u8',
                            title: 'Channel One',
                            category_id: 'live',
                            added_at: '2026-03-26T12:00:00.000Z',
                        },
                    ],
                })
            ),
            removeFromM3uRecentlyViewed: jest
                .fn()
                .mockReturnValue(of({ recentlyViewed: [] })),
            removeFromPortalRecentlyViewed: jest
                .fn()
                .mockReturnValue(of({ recentlyViewed: [] })),
            removeFromPlaylistRecentlyViewedBatch: jest
                .fn()
                .mockReturnValue(of({ recentlyViewed: [] })),
            clearPlaylistRecentlyViewed: jest
                .fn()
                .mockReturnValue(of({ recentlyViewed: [] })),
            getAllPlaylists: jest.fn().mockReturnValue(of([])),
        };
        dbService = {
            getGlobalRecentlyViewed: jest.fn().mockResolvedValue([]),
            getRecentItems: jest.fn().mockResolvedValue([]),
            removeRecentItem: jest.fn().mockResolvedValue(true),
            removeRecentItemsBatch: jest.fn().mockResolvedValue(true),
            clearPlaylistRecentItems: jest.fn().mockResolvedValue(true),
            clearGlobalRecentlyViewed: jest.fn().mockResolvedValue(undefined),
            addRecentItem: jest.fn().mockResolvedValue(true),
            getContentByXtreamId: jest.fn().mockResolvedValue(null),
        };
        xtreamDataSource = {
            addRecentItem: jest.fn().mockResolvedValue(undefined),
            clearRecentItems: jest.fn().mockResolvedValue(undefined),
            getContentByXtreamId: jest.fn().mockResolvedValue(null),
            getRecentItems: jest.fn().mockResolvedValue([]),
            removeRecentItem: jest.fn().mockResolvedValue(undefined),
            supportsPortableHistory: jest.fn().mockResolvedValue(false),
        };

        TestBed.configureTestingModule({
            providers: [
                UnifiedRecentDataService,
                { provide: Store, useValue: store },
                { provide: PlaylistsService, useValue: playlistsService },
                { provide: DatabaseService, useValue: dbService },
                {
                    provide: XTREAM_DATA_SOURCE,
                    useValue: xtreamDataSource,
                },
            ],
        });

        service = TestBed.inject(UnifiedRecentDataService);
    });

    it.each([
        ['all', true],
        ['playlist', true],
        ['all', false],
        ['playlist', false],
    ] as const)(
        'retains desktop catalog status through the history bridge, scope=%s native=%s',
        async (scope, native) => {
            const active = jest
                .spyOn(TestBed.inject(HISTORY_PLAYLIST_BRIDGE), 'active')
                .mockReturnValue(true);
            const sqlite = jest
                .spyOn(
                    TestBed.inject(RuntimeCapabilitiesService),
                    'supportsXtreamSqliteDataSource',
                    'get'
                )
                .mockReturnValue(native);
            try {
                store.select.mockReturnValue(
                    of([
                        {
                            _id: 'synthetic-xtream',
                            title: 'Synthetic source',
                            serverUrl: 'https://portal.example',
                            xtreamContentTypes: ['live'],
                        } satisfies Partial<PlaylistMeta>,
                    ])
                );
                xtreamDataSource.getRecentItems.mockResolvedValue(
                    ['movie', 'live'].map((type, index) => ({
                        id: index + 1,
                        xtream_id: index + 42,
                        type,
                        title: `Synthetic ${type}`,
                        category_id: 7,
                        poster_url: '',
                        catalog_status: 'present',
                        viewed_at: '2026-11-06T12:00:00Z',
                    }))
                );
                const items = await service.getRecentItems(
                    scope,
                    scope === 'playlist' ? 'synthetic-xtream' : undefined,
                    'xtream'
                );
                expect(items).toHaveLength(2);
                expect(
                    Boolean(
                        items.find((item) => item.contentType === 'movie')
                            ?.catalogDisabled
                    )
                ).toBe(native);
                expect(
                    Boolean(
                        items.find((item) => item.contentType === 'live')
                            ?.catalogDisabled
                    )
                ).toBe(false);
                expect(
                    items.every((item) => item.catalogStatus === 'present')
                ).toBe(true);
            } finally {
                active.mockRestore();
                sqlite.mockRestore();
            }
        }
    );

    it('rehydrates M3U recent items with stream and channel metadata', async () => {
        const items = await service.getRecentItems('playlist', 'm3u-1', 'm3u');

        expect(items).toHaveLength(1);
        expect(items[0]).toMatchObject({
            uid: 'm3u::m3u-1::https://example.com/2.m3u8',
            sourceType: 'm3u',
            streamUrl: 'https://example.com/2.m3u8',
            channelId: 'channel-2',
            name: 'Recent Channel',
            tvgId: 'recent-two',
            logo: 'two.png',
            radio: 'true',
            m3uChannel: channels[1],
        });
    });

    it('records M3U live playback through playlist recently viewed storage', async () => {
        const item = {
            uid: 'm3u::m3u-1::https://example.com/1.m3u8',
            name: 'Channel One',
            contentType: 'live',
            sourceType: 'm3u',
            playlistId: 'm3u-1',
            playlistName: 'M3U List',
            streamUrl: 'https://example.com/1.m3u8',
            channelId: 'channel-1',
            tvgId: 'one',
            logo: 'one.png',
        } satisfies UnifiedCollectionItem;

        const recorded = await service.recordLivePlayback(item);

        expect(playlistsService.addM3uRecentlyViewed).toHaveBeenCalledWith(
            'm3u-1',
            expect.objectContaining<Partial<M3uRecentlyViewedItem>>({
                source: 'm3u',
                url: 'https://example.com/1.m3u8',
                channel_id: 'channel-1',
                tvg_id: 'one',
            })
        );
        expect(store.dispatch).toHaveBeenCalledWith(
            expect.objectContaining({
                type: expect.stringContaining('Update Playlist Meta'),
            })
        );
        expect(recorded.viewedAt).toBeTruthy();
    });

    it('records a duplicated companion channel using its SQLite category', async () => {
        jest.spyOn(
            TestBed.inject(RuntimeCapabilitiesService),
            'supportsXtreamSqliteDataSource',
            'get'
        ).mockReturnValue(true);
        dbService.getContentByXtreamId.mockImplementation(
            async (_id, _playlistId, _type, _identity, categoryId) =>
                categoryId === 50 ? { id: 123 } : null
        );

        await service.recordPlayback({
            uid: 'xtream::synthetic-source::live:7',
            name: 'Synthetic channel',
            contentType: 'live',
            sourceType: 'xtream',
            playlistId: 'synthetic-source',
            playlistName: 'Synthetic source',
            xtreamId: 7,
            categoryId: 900,
            xtreamCategoryRowId: 50,
        });

        expect(dbService.addRecentItem).toHaveBeenCalledWith(
            123,
            'synthetic-source',
            undefined,
            expect.any(String)
        );
    });

    it('records Xtream playback with a type-aware fallback lookup', async () => {
        dbService.getContentByXtreamId.mockResolvedValue({
            id: 3867578,
            xtream_id: 290,
            type: 'live',
            title: 'SE: V Film Premiere FHD',
        });

        const item = {
            uid: 'xtream::xtream-1::live:290',
            name: 'SE: V Film Premiere FHD',
            contentType: 'live',
            sourceType: 'xtream',
            playlistId: 'xtream-1',
            playlistName: 'Xtream One',
            xtreamId: 290,
        } satisfies UnifiedCollectionItem;

        const recorded = await service.recordLivePlayback(item);

        expect(dbService.getContentByXtreamId).toHaveBeenCalledWith(
            290,
            'xtream-1',
            'live'
        );
        expect(dbService.addRecentItem).toHaveBeenCalledWith(
            3867578,
            'xtream-1'
        );
        expect(recorded).toEqual(
            expect.objectContaining({
                contentId: 3867578,
                viewedAt: expect.any(String),
            })
        );
    });

    it('passes the displayed live identity to cold PWA playback history', async () => {
        Object.defineProperty(window, 'electron', {
            value: undefined,
            configurable: true,
        });
        const item = {
            uid: 'xtream::xtream-1::live:290',
            name: 'Played B',
            contentType: 'live',
            sourceType: 'xtream',
            playlistId: 'xtream-1',
            playlistName: 'Xtream One',
            contentId: 290,
            xtreamId: 290,
            logo: 'b.jpg',
            categoryId: '2',
            xtreamIdentity: { tmdbId: 200, releaseYear: 2002 },
        } satisfies UnifiedCollectionItem;
        await service.recordLivePlayback(item);
        expect(xtreamDataSource.addRecentItem).toHaveBeenCalledWith(
            { id: 290, type: 'live', providerId: 290 },
            'xtream-1',
            undefined,
            {
                title: 'Played B',
                posterUrl: 'b.jpg',
                categoryId: '2',
                tmdbId: 200,
                releaseYear: 2002,
            }
        );
    });

    it('uses the Xtream id as the PWA recent key when cached content is cold', async () => {
        Object.defineProperty(window, 'electron', {
            value: undefined,
            configurable: true,
        });
        xtreamDataSource.getContentByXtreamId.mockResolvedValue(null);

        const item = {
            uid: 'xtream::xtream-1::movie:290',
            name: 'PWA Movie',
            contentType: 'movie',
            sourceType: 'xtream',
            playlistId: 'xtream-1',
            playlistName: 'Xtream One',
            xtreamId: 290,
        } satisfies UnifiedCollectionItem;

        const recorded = await service.recordLivePlayback(item);

        expect(xtreamDataSource.getContentByXtreamId).toHaveBeenCalledWith(
            290,
            'xtream-1',
            'movie'
        );
        expect(xtreamDataSource.addRecentItem).toHaveBeenCalledWith(
            { id: 290, type: 'movie', providerId: 290 },
            'xtream-1',
            undefined,
            { title: 'PWA Movie', posterUrl: undefined, categoryId: undefined }
        );
        expect(dbService.addRecentItem).not.toHaveBeenCalled();
        expect(recorded).toEqual(
            expect.objectContaining({
                contentId: 290,
                viewedAt: expect.any(String),
            })
        );
    });

    it('uses the active Xtream data source when the Electron bridge lacks activity storage methods', async () => {
        Object.defineProperty(window, 'electron', {
            value: {} as Window['electron'],
            configurable: true,
        });

        await service.removeRecentItem({
            uid: 'xtream::xtream-1::movie:290',
            name: 'Partial Bridge Movie',
            contentType: 'movie',
            sourceType: 'xtream',
            playlistId: 'xtream-1',
            playlistName: 'Xtream One',
            xtreamId: 290,
            contentId: 444,
        } satisfies UnifiedCollectionItem);

        expect(xtreamDataSource.removeRecentItem).toHaveBeenCalledWith(
            { id: 444, type: 'movie', providerId: 290 },
            'xtream-1'
        );
        expect(dbService.removeRecentItem).not.toHaveBeenCalled();
    });

    it('builds distinct Xtream recent UIDs when live and series share an xtream id', async () => {
        store.select.mockReturnValue(
            of([
                {
                    _id: 'xtream-1',
                    title: 'Xtream One',
                    serverUrl: 'https://example.com',
                } satisfies Partial<PlaylistMeta>,
            ])
        );
        dbService.getRecentItems.mockResolvedValue([
            {
                id: 3867578,
                category_id: 11,
                title: 'SE: V Film Premiere FHD',
                poster_url: 'https://example.com/live.png',
                xtream_id: 290,
                type: 'live',
                tv_archive: 1,
                tv_archive_duration: 3,
                viewed_at: '2026-04-21T20:42:27.000Z',
            },
            {
                id: 3941697,
                category_id: 17,
                title: 'Krypton',
                poster_url: 'https://example.com/krypton.png',
                xtream_id: 290,
                type: 'series',
                viewed_at: '2026-04-21T20:43:27.000Z',
            },
        ]);

        const items = await service.getRecentItems(
            'playlist',
            'xtream-1',
            'xtream'
        );

        expect(items).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    uid: 'xtream::xtream-1::live:290',
                    contentType: 'live',
                    contentId: 3867578,
                    // Regression for issue #1138: archive metadata must
                    // survive the recent mapping for catch-up.
                    tvArchive: 1,
                    tvArchiveDuration: 3,
                }),
                expect.objectContaining({
                    uid: 'xtream::xtream-1::series:290',
                    contentType: 'series',
                    contentId: 3941697,
                }),
            ])
        );
    });

    it.each(['present', 'missing', 'unknown'] as const)(
        'carries %s PWA Xtream availability into Recent',
        async (catalogStatus) => {
            Object.defineProperty(window, 'electron', {
                value: undefined,
                configurable: true,
            });
            store.select.mockReturnValue(
                of([
                    {
                        _id: 'xtream-1',
                        title: 'Xtream PWA',
                        serverUrl: 'https://example.com',
                    } satisfies Partial<PlaylistMeta>,
                ])
            );
            xtreamDataSource.getRecentItems.mockResolvedValue([
                {
                    id: 202,
                    catalog_status: catalogStatus,
                    category_id: 20,
                    title: 'Movie One',
                    type: 'movie',
                    poster_url: 'movie.png',
                    backdrop_url: 'backdrop.png',
                    xtream_id: 202,
                    viewed_at: '2026-05-21T12:00:00.000Z',
                },
            ]);

            const items = await service.getRecentItems(
                'playlist',
                'xtream-1',
                'xtream'
            );

            expect(xtreamDataSource.getRecentItems).toHaveBeenCalledWith(
                'xtream-1'
            );
            expect(dbService.getRecentItems).not.toHaveBeenCalled();
            expect(items).toEqual([
                expect.objectContaining({
                    uid: 'xtream::xtream-1::movie:202',
                    catalogStatus,
                    sourceType: 'xtream',
                    contentType: 'movie',
                    name: 'Movie One',
                    playlistName: 'Xtream PWA',
                    posterUrl: 'movie.png',
                    viewedAt: '2026-05-21T12:00:00.000Z',
                }),
            ]);
        }
    );

    it('does not load Stalker portals through the PWA Xtream global recent path', async () => {
        Object.defineProperty(window, 'electron', {
            value: undefined,
            configurable: true,
        });
        store.select.mockReturnValue(
            of([
                {
                    _id: 'xtream-1',
                    title: 'Xtream PWA',
                    serverUrl: 'https://xtream.example.com',
                },
                {
                    _id: 'stalker-1',
                    title: 'Stalker Portal',
                    serverUrl: 'https://stalker.example.com',
                    macAddress: '00:11:22:33:44:55',
                },
            ] satisfies Partial<PlaylistMeta>[])
        );

        await service.getRecentItems('all');

        expect(xtreamDataSource.getRecentItems).toHaveBeenCalledTimes(1);
        expect(xtreamDataSource.getRecentItems).toHaveBeenCalledWith(
            'xtream-1'
        );
    });

    it.each(['playlist', 'all'] as const)(
        'orders a %s clear between live playback writes during catalog replacement',
        async (scope) => {
            jest.spyOn(
                TestBed.inject(RuntimeCapabilitiesService),
                'supportsXtreamSqliteDataSource',
                'get'
            ).mockReturnValue(true);
            const activity = TestBed.inject(SourceActivityService);
            const playlistId = 'synthetic-source';
            const release = activity.begin([playlistId]);
            const calls: string[] = [];
            const item: UnifiedCollectionItem = {
                uid: 'xtream::synthetic-source::live:42',
                name: 'Synthetic live item',
                contentType: 'live',
                sourceType: 'xtream',
                playlistId,
                playlistName: 'Synthetic source',
                xtreamId: 42,
            };
            dbService.getContentByXtreamId.mockImplementation(async (id) => ({
                id,
            }));
            dbService.addRecentItem.mockImplementation(async (id) => {
                calls.push(`play ${id}`);
                return true;
            });
            const clear = async () => {
                calls.push('clear');
                return true;
            };
            dbService.clearPlaylistRecentItems.mockImplementation(clear);
            dbService.clearGlobalRecentlyViewed.mockImplementation(clear);

            const before = service.recordPlayback(item);
            const cleared = service.clearRecentItems(scope, playlistId);
            const after = service.recordPlayback({
                ...item,
                playlistId: scope === 'all' ? 'synthetic-other' : playlistId,
                xtreamId: 43,
            });
            await Promise.resolve();
            const callsWhileReplacing = [...calls];
            release();
            await Promise.all([before, cleared, after]);

            expect(callsWhileReplacing).toEqual([]);
            expect(calls).toEqual(['play 42', 'clear', 'play 43']);
            if (scope === 'playlist')
                expect(dbService.clearPlaylistRecentItems).toHaveBeenCalledWith(
                    playlistId
                );
            else expect(dbService.clearGlobalRecentlyViewed).toHaveBeenCalled();
        }
    );

    it.each(['playlist', 'all'] as const)(
        'makes a standalone %s clear wait for the catalog recovery journal',
        async (scope) => {
            jest.spyOn(
                TestBed.inject(RuntimeCapabilitiesService),
                'supportsXtreamSqliteDataSource',
                'get'
            ).mockReturnValue(true);
            const playlistId = 'synthetic-replacing';
            const activity = TestBed.inject(SourceActivityService);
            store.select.mockReturnValue(
                of([
                    {
                        _id: playlistId,
                        title: 'Synthetic source',
                        serverUrl: 'https://provider.example.test',
                    },
                ])
            );
            const release = activity.begin([playlistId]);
            const clear =
                scope === 'all'
                    ? dbService.clearGlobalRecentlyViewed
                    : dbService.clearPlaylistRecentItems;
            const pending = service.clearRecentItems(scope, playlistId);
            try {
                await new Promise((resolve) => setTimeout(resolve, 0));
                expect(clear).not.toHaveBeenCalled();
            } finally {
                release();
                await pending;
            }
            expect(clear).toHaveBeenCalledTimes(1);
        }
    );

    it('cancels queued native watches and clears when history consent changes', async () => {
        jest.spyOn(
            TestBed.inject(RuntimeCapabilitiesService),
            'supportsXtreamSqliteDataSource',
            'get'
        ).mockReturnValue(true);
        const saved = localStorage.getItem(CONNECTION_KEY);
        const consentKey =
            'iptvnator-server:synthetic-instance:history-consent-v1';
        const previousConsent = localStorage.getItem(consentKey);
        const epochKey =
            'iptvnator-server:synthetic-instance:history-source-epoch:synthetic-source';
        const previousEpoch = localStorage.getItem(epochKey);
        localStorage.setItem(
            CONNECTION_KEY,
            JSON.stringify({
                apiUrl: 'https://synthetic.invalid/api',
                instanceId: 'synthetic-instance',
            })
        );
        await prepareSourceConnection();
        const release = TestBed.inject(SourceActivityService).begin([
            'synthetic-source',
        ]);
        try {
            localStorage.setItem(consentKey, '{"enabled":false}');
            const item: UnifiedCollectionItem = {
                uid: 'xtream::synthetic-source::live:42',
                name: 'Synthetic channel',
                contentType: 'live',
                sourceType: 'xtream',
                playlistId: 'synthetic-source',
                playlistName: 'Synthetic source',
                xtreamId: 42,
            };
            const watch = service.recordPlayback(item);
            const clear = service.clearRecentItems('all');
            const remove = service.removeRecentItem(item);
            const batch = service.removeRecentItemsBatch([item]);
            localStorage.setItem(consentKey, '{"enabled":true}');
            release();
            const [, , removed, removedBatch] = await Promise.all([
                watch,
                clear,
                remove,
                batch,
            ]);

            expect(removed).toBe(false);
            expect(removedBatch).toBe(false);
            expect(dbService.removeRecentItem).not.toHaveBeenCalled();
            expect(dbService.removeRecentItemsBatch).not.toHaveBeenCalled();
            expect(dbService.getContentByXtreamId).not.toHaveBeenCalled();
            expect(dbService.clearGlobalRecentlyViewed).not.toHaveBeenCalled();
            expect(xtreamDataSource.clearRecentItems).not.toHaveBeenCalled();

            const finishSecondReplacement = TestBed.inject(
                SourceActivityService
            ).begin([item.playlistId]);
            try {
                dbService.getContentByXtreamId.mockResolvedValue({ id: 502 });
                dbService.removeRecentItemsBatch.mockResolvedValue(true);
                const partial = service.removeRecentItemsBatch([
                    item,
                    {
                        ...item,
                        uid: 'xtream::synthetic-other::live:43',
                        playlistId: 'synthetic-other',
                        xtreamId: 43,
                    },
                ]);
                localStorage.setItem(epochKey, 'replaced');
                finishSecondReplacement();
                await expect(partial).resolves.toBe(false);
                expect(dbService.removeRecentItemsBatch).toHaveBeenCalledWith([
                    { contentId: 502, playlistId: 'synthetic-other' },
                ]);
            } finally {
                finishSecondReplacement();
            }
        } finally {
            release();
            if (saved == null) localStorage.removeItem(CONNECTION_KEY);
            else localStorage.setItem(CONNECTION_KEY, saved);
            if (previousConsent == null) localStorage.removeItem(consentKey);
            else localStorage.setItem(consentKey, previousConsent);
            if (previousEpoch == null) localStorage.removeItem(epochKey);
            else localStorage.setItem(epochKey, previousEpoch);
            await prepareSourceConnection();
        }
    });

    it('stops a PWA history clear when the profile changes during the first write', async () => {
        Object.defineProperty(window, 'electron', {
            value: undefined,
            configurable: true,
        });
        xtreamDataSource.clearRecentItems.mockImplementation(async () => {
            setActivePersonalScope(
                'profile:11111111-1111-4111-8111-111111111111'
            );
        });
        try {
            await service.clearRecentItems('playlist', 'synthetic-source');
            expect(xtreamDataSource.clearRecentItems).toHaveBeenCalled();
            expect(
                playlistsService.clearPlaylistRecentlyViewed
            ).not.toHaveBeenCalled();
        } finally {
            setActivePersonalScope('shared');
        }
    });

    it('clears Xtream recent localStorage during global PWA clear', async () => {
        Object.defineProperty(window, 'electron', {
            value: undefined,
            configurable: true,
        });
        store.select.mockReturnValue(
            of([
                {
                    _id: 'xtream-1',
                    title: 'Xtream PWA',
                    serverUrl: 'https://xtream.example.com',
                } satisfies Partial<PlaylistMeta>,
            ])
        );
        playlistsService.getAllPlaylists.mockReturnValue(
            of([
                {
                    _id: 'm3u-1',
                    title: 'M3U List',
                },
                {
                    _id: 'stalker-1',
                    title: 'Stalker Portal',
                    serverUrl: 'https://stalker.example.com',
                    macAddress: '00:11:22:33:44:55',
                },
            ] satisfies Partial<Playlist>[])
        );

        await service.clearRecentItems('all');

        expect(dbService.clearGlobalRecentlyViewed).not.toHaveBeenCalled();
        expect(xtreamDataSource.clearRecentItems).toHaveBeenCalledWith(
            'xtream-1'
        );
        expect(
            playlistsService.clearPlaylistRecentlyViewed
        ).toHaveBeenCalledWith('m3u-1');
        expect(
            playlistsService.clearPlaylistRecentlyViewed
        ).toHaveBeenCalledWith('stalker-1');
        expect(
            playlistsService.clearPlaylistRecentlyViewed
        ).not.toHaveBeenCalledWith('xtream-1');
    });

    it('keeps Stalker radio recent items in the live collection with radio metadata', async () => {
        store.select.mockReturnValue(
            of([
                {
                    _id: 'stalker-1',
                    title: 'Stalker Portal',
                    macAddress: '00:11:22:33:44:55',
                    recentlyViewed: [
                        {
                            id: '40001',
                            title: 'Jazz Radio',
                            name: 'Jazz Radio',
                            category_id: 'radio-genre-1',
                            cmd: 'ffrt4://radio/40001/index.mp3',
                            logo: 'jazz.png',
                            radio: true,
                            added_at: '2026-03-26T12:00:00.000Z',
                        },
                    ],
                } satisfies Partial<PlaylistMeta>,
            ])
        );
        playlistsService.getPlaylistById.mockReturnValue(
            of({
                _id: 'stalker-1',
                title: 'Stalker Portal',
                portalUrl: 'https://stalker.example.com/portal.php',
                macAddress: '00:11:22:33:44:55',
            } satisfies Partial<Playlist>)
        );

        const items = await service.getRecentItems(
            'playlist',
            'stalker-1',
            'stalker'
        );

        expect(items).toEqual([
            expect.objectContaining({
                uid: 'stalker::stalker-1::{"provider":"stalker","kind":"radio","id":"40001"}',
                name: 'Jazz Radio',
                contentType: 'live',
                logo: 'jazz.png',
                posterUrl: null,
                radio: 'true',
                stalkerCmd: 'ffrt4://radio/40001/index.mp3',
                categoryId: 'radio-genre-1',
            }),
        ]);
    });

    it('gives a live channel and a movie that share a Stalker id distinct uids', async () => {
        // Playing one promotes it by uid; with one shared uid the other row
        // left the Recent list.
        const rows = [
            {
                id: '42',
                name: 'Synthetic Channel',
                favoriteContentType: 'itv',
                added_at: '2026-03-26T12:00:00.000Z',
            },
            {
                id: '42',
                name: 'Synthetic Film',
                favoriteContentType: 'vod',
                added_at: '2026-03-26T11:00:00.000Z',
            },
        ];
        store.select.mockReturnValue(
            of([
                {
                    _id: 'stalker-1',
                    title: 'Stalker Portal',
                    portalUrl: 'https://stalker.example.com/portal.php',
                    macAddress: '00:11:22:33:44:55',
                    recentlyViewed: rows,
                } as unknown as PlaylistMeta,
            ])
        );
        playlistsService.getPlaylistById.mockReturnValue(
            of({
                _id: 'stalker-1',
                title: 'Stalker Portal',
                portalUrl: 'https://stalker.example.com/portal.php',
                macAddress: '00:11:22:33:44:55',
            } satisfies Partial<Playlist>)
        );

        const items = await service.getRecentItems(
            'playlist',
            'stalker-1',
            'stalker'
        );

        expect(items).toHaveLength(2);
        expect(new Set(items.map((item) => item.uid)).size).toBe(2);
    });

    it('coalesces multiple M3U items from one playlist into a single batched removal', async () => {
        const items: UnifiedCollectionItem[] = [
            {
                uid: 'm3u::m3u-1::https://example.com/1.m3u8',
                name: 'Channel One',
                contentType: 'live',
                sourceType: 'm3u',
                playlistId: 'm3u-1',
                playlistName: 'M3U List',
                streamUrl: 'https://example.com/1.m3u8',
            },
            {
                uid: 'm3u::m3u-1::https://example.com/2.m3u8',
                name: 'Channel Two',
                contentType: 'live',
                sourceType: 'm3u',
                playlistId: 'm3u-1',
                playlistName: 'M3U List',
                streamUrl: 'https://example.com/2.m3u8',
            },
        ];

        await service.removeRecentItemsBatch(items);

        expect(
            playlistsService.removeFromPlaylistRecentlyViewedBatch
        ).toHaveBeenCalledTimes(1);
        expect(
            playlistsService.removeFromPlaylistRecentlyViewedBatch
        ).toHaveBeenCalledWith('m3u-1', [
            'https://example.com/1.m3u8',
            'https://example.com/2.m3u8',
        ]);
        expect(
            playlistsService.removeFromM3uRecentlyViewed
        ).not.toHaveBeenCalled();
        expect(store.dispatch).toHaveBeenCalledTimes(1);
    });

    it('groups Stalker items by their stalker id and skips entries without an identity', async () => {
        const items: UnifiedCollectionItem[] = [
            {
                uid: 'stalker::stalker-1::42',
                name: 'Stalker Live A',
                contentType: 'live',
                sourceType: 'stalker',
                playlistId: 'stalker-1',
                playlistName: 'Stalker',
                stalkerId: '42',
            },
            {
                uid: 'stalker::stalker-1::43',
                name: 'Stalker Live B',
                contentType: 'live',
                sourceType: 'stalker',
                playlistId: 'stalker-1',
                playlistName: 'Stalker',
                stalkerId: '43',
            },
        ];

        await service.removeRecentItemsBatch(items);

        expect(
            playlistsService.removeFromPlaylistRecentlyViewedBatch
        ).toHaveBeenCalledTimes(1);
        expect(
            playlistsService.removeFromPlaylistRecentlyViewedBatch
        ).toHaveBeenCalledWith('stalker-1', ['42', '43']);
    });

    it.each([
        { kind: 'single', refreshed: false, rowId: 501 },
        { kind: 'batch', refreshed: false, rowId: 501 },
        { kind: 'single', refreshed: true, rowId: 502 },
        { kind: 'batch', refreshed: true, rowId: 502 },
        { kind: 'single', refreshed: true, rowId: null },
        { kind: 'batch', refreshed: true, rowId: null },
    ])(
        'removes live history by provider identity ($kind, row $rowId)',
        async ({ kind, refreshed, rowId }) => {
            const runtime = TestBed.inject(RuntimeCapabilitiesService);
            jest.spyOn(
                runtime,
                'supportsXtreamSqliteDataSource',
                'get'
            ).mockReturnValue(true);
            jest.spyOn(
                runtime,
                'supportsXtreamStartupRefresh',
                'get'
            ).mockReturnValue(true);
            const activity = TestBed.inject(SourceActivityService);
            const playlistId = 'synthetic-source';
            const selectedCategory = 19;
            const finishReplacement = refreshed && activity.begin([playlistId]);
            const item: UnifiedCollectionItem = {
                uid: 'xtream::synthetic-source::live:42',
                name: 'Synthetic live item',
                contentType: 'live',
                sourceType: 'xtream',
                playlistId,
                playlistName: 'Synthetic source',
                contentId: 501,
                categoryId: selectedCategory,
                xtreamId: 42,
            };
            dbService.getContentByXtreamId.mockResolvedValue(
                rowId == null ? null : { id: rowId }
            );
            dbService.removeRecentItem.mockResolvedValueOnce(refreshed);
            dbService.removeRecentItemsBatch.mockResolvedValueOnce(refreshed);
            const change = jest.fn();
            window.addEventListener('iptvnator-history-changed', change, {
                once: true,
            });

            const result =
                kind === 'single'
                    ? service.removeRecentItem(item)
                    : service.removeRecentItemsBatch([item]);
            try {
                if (refreshed) {
                    await Promise.resolve();
                    expect(
                        dbService.getContentByXtreamId
                    ).not.toHaveBeenCalled();
                    expect(dbService.removeRecentItem).not.toHaveBeenCalled();
                    expect(
                        dbService.removeRecentItemsBatch
                    ).not.toHaveBeenCalled();
                }
            } finally {
                if (finishReplacement) finishReplacement();
            }

            await expect(result).resolves.toBe(refreshed);
            expect(dbService.getContentByXtreamId).toHaveBeenCalledWith(
                42,
                playlistId,
                'live',
                undefined,
                selectedCategory,
                undefined,
                true
            );
            expect(dbService.removeRecentItem).not.toHaveBeenCalled();
            expect(dbService.removeRecentItemsBatch).toHaveBeenCalledWith([
                { liveXtreamId: 42, playlistId },
            ]);
            window.removeEventListener('iptvnator-history-changed', change);
            expect(change).toHaveBeenCalledTimes(Number(refreshed));
            expect(activity.isBusy(playlistId)).toBe(false);
        }
    );

    it.each([true, false])(
        'only removes missing catalog rows by provider ID when history is portable (%s)',
        async (portable) => {
            const synced = jest
                .spyOn(TestBed.inject(HISTORY_PLAYLIST_BRIDGE), 'active')
                .mockReturnValue(true);
            const sqlite = jest
                .spyOn(
                    TestBed.inject(RuntimeCapabilitiesService),
                    'supportsXtreamSqliteDataSource',
                    'get'
                )
                .mockReturnValue(true);
            const item: UnifiedCollectionItem = {
                uid: 'xtream::synthetic-source::live:42',
                name: 'Synthetic live item',
                contentType: 'live',
                sourceType: 'xtream',
                playlistId: 'synthetic-source',
                playlistName: 'Synthetic source',
                categoryId: 8,
                contentId: 501,
                xtreamId: 42,
            };
            xtreamDataSource.supportsPortableHistory.mockResolvedValue(
                portable
            );
            try {
                await service.removeRecentItemsBatch([
                    item,
                    { ...item, xtreamId: 43 },
                ]);
                expect(dbService.removeRecentItemsBatch).not.toHaveBeenCalled();
                expect(xtreamDataSource.removeRecentItem.mock.calls).toEqual(
                    portable
                        ? [42, 43].map((id) => [
                              { id, type: 'live', providerId: id },
                              item.playlistId,
                          ])
                        : []
                );
            } finally {
                synced.mockRestore();
                sqlite.mockRestore();
            }
        }
    );

    it('routes Xtream items through dbService and m3u items through the batch helper', async () => {
        const items: UnifiedCollectionItem[] = [
            {
                uid: 'xtream::xtream-1::live:290',
                name: 'Xtream Live',
                contentType: 'live',
                sourceType: 'xtream',
                playlistId: 'xtream-1',
                playlistName: 'Xtream',
                contentId: 3867578,
                xtreamId: 290,
            },
            {
                uid: 'm3u::m3u-1::https://example.com/1.m3u8',
                name: 'Channel One',
                contentType: 'live',
                sourceType: 'm3u',
                playlistId: 'm3u-1',
                playlistName: 'M3U List',
                streamUrl: 'https://example.com/1.m3u8',
            },
        ];

        await service.removeRecentItemsBatch(items);

        expect(dbService.removeRecentItemsBatch).toHaveBeenCalledTimes(1);
        expect(dbService.removeRecentItemsBatch).toHaveBeenCalledWith([
            { contentId: 3867578, playlistId: 'xtream-1' },
        ]);
        expect(
            playlistsService.removeFromPlaylistRecentlyViewedBatch
        ).toHaveBeenCalledTimes(1);
        expect(
            playlistsService.removeFromPlaylistRecentlyViewedBatch
        ).toHaveBeenCalledWith('m3u-1', ['https://example.com/1.m3u8']);
    });

    it('normalizes SQLite-style Xtream recent timestamps to ISO before exposing them', async () => {
        store.select.mockReturnValue(
            of([
                playlistMeta,
                {
                    _id: 'xtream-1',
                    title: 'Xtream One',
                    serverUrl: 'https://example.com',
                } satisfies Partial<PlaylistMeta>,
            ])
        );
        dbService.getGlobalRecentlyViewed.mockResolvedValue([
            {
                id: 3940227,
                category_id: 18,
                title: 'Unter Nachbarn - 2011',
                poster_url: 'https://example.com/unter.png',
                xtream_id: 815302,
                type: 'movie',
                playlist_id: 'xtream-1',
                playlist_name: 'Xtream One',
                viewed_at: '2026-04-21 22:49:02',
            },
            {
                id: 3867578,
                category_id: 11,
                title: 'Live With Archive',
                poster_url: 'https://example.com/live.png',
                xtream_id: 290,
                type: 'live',
                tv_archive: 1,
                tv_archive_duration: 3,
                playlist_id: 'xtream-1',
                playlist_name: 'Xtream One',
                viewed_at: '2026-04-21 20:42:27',
            },
        ]);

        const items = await service.getRecentItems('all');
        const xtreamItem = items.find(
            (item) => item.name === 'Unter Nachbarn - 2011'
        );

        expect(xtreamItem).toEqual(
            expect.objectContaining({
                name: 'Unter Nachbarn - 2011',
                viewedAt: '2026-04-21T22:49:02.000Z',
            })
        );
        // Regression for issue #1138: archive metadata must survive the
        // global recent mapping for catch-up.
        expect(items).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    name: 'Live With Archive',
                    tvArchive: 1,
                    tvArchiveDuration: 3,
                }),
            ])
        );
    });
});
