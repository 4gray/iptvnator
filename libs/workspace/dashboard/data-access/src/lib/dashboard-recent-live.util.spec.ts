import type {
    PortalFavoriteItem,
    PortalRecentItem,
} from '@iptvnator/shared/interfaces';
import { signal } from '@angular/core';
import { DashboardDataService } from './dashboard-data.service';
import {
    buildLiveFavoriteIdentitySet,
    getRecentLivePlaylistNavigation,
    isRecentLiveItemFavorite,
    recentLiveCollectionItem,
} from './dashboard-recent-live.util';

const recent = (overrides: Partial<PortalRecentItem>): PortalRecentItem =>
    ({
        id: 1,
        title: 'Synthetic channel',
        type: 'live',
        playlist_id: 'source-a',
        playlist_name: 'Demo TV',
        category_id: '7',
        xtream_id: 101,
        viewed_at: '2026-12-20',
        source: 'xtream',
        ...overrides,
    }) as PortalRecentItem;

const favorite = (overrides: Partial<PortalFavoriteItem>) =>
    ({
        id: 'fav',
        title: 'Synthetic channel',
        type: 'live',
        playlist_id: 'source-a',
        category_id: '7',
        xtream_id: 101,
        added_at: '2026-12-01',
        source: 'xtream',
        ...overrides,
    }) as PortalFavoriteItem;

describe('recent live favorite identity', () => {
    it('matches a channel by its provider id inside the same playlist', () => {
        const favorites = buildLiveFavoriteIdentitySet([
            favorite({}),
            favorite({ type: 'movie', xtream_id: 202 }),
        ]);

        expect(isRecentLiveItemFavorite(recent({}), favorites)).toBe(true);
        expect(
            isRecentLiveItemFavorite(recent({ xtream_id: 202 }), favorites)
        ).toBe(false);
        expect(
            isRecentLiveItemFavorite(
                recent({ playlist_id: 'source-b' }),
                favorites
            )
        ).toBe(false);
    });

    it('matches an M3U favorite saved by URL or by channel id', () => {
        const byChannelId = buildLiveFavoriteIdentitySet([
            favorite({
                source: 'm3u',
                id: 'channel-9',
                xtream_id: 'channel-9',
            }),
        ]);
        const item = recent({
            source: 'm3u',
            id: 'channel-9',
            xtream_id: 'http://stream.invalid/9.m3u8',
        });

        expect(isRecentLiveItemFavorite(item, byChannelId)).toBe(true);
    });
});

describe('getRecentLivePlaylistNavigation', () => {
    it('opens an Xtream channel in the source live section', () => {
        expect(getRecentLivePlaylistNavigation(recent({}))?.link).toEqual(
            expect.arrayContaining(['xtreams', 'source-a'])
        );
    });

    it('opens an M3U channel by its stream URL', () => {
        expect(
            getRecentLivePlaylistNavigation(
                recent({
                    source: 'm3u',
                    xtream_id: 'http://stream.invalid/9.m3u8',
                })
            )
        ).toEqual({
            link: ['/workspace', 'playlists', 'source-a', 'all'],
            state: { openM3uChannelUrl: 'http://stream.invalid/9.m3u8' },
        });
    });

    it('cannot locate Stalker radio or non-live rows', () => {
        expect(
            getRecentLivePlaylistNavigation(
                recent({
                    source: 'stalker',
                    xtream_id: '55',
                    stalker_item: { id: '55', radio: true },
                })
            )
        ).toBeNull();
        expect(
            getRecentLivePlaylistNavigation(recent({ type: 'movie' }))
        ).toBeNull();
    });
});

describe('recentLiveCollectionItem', () => {
    it('builds the Xtream row with its stream and content ids', () => {
        expect(recentLiveCollectionItem(recent({}))).toMatchObject({
            uid: 'xtream::source-a::live:101',
            sourceType: 'xtream',
            contentType: 'live',
            xtreamId: 101,
            contentId: 1,
            playlistName: 'Demo TV',
        });
    });

    it('builds the M3U row with stream URL and channel id', () => {
        expect(
            recentLiveCollectionItem(
                recent({
                    source: 'm3u',
                    id: 'channel-9',
                    xtream_id: 'http://stream.invalid/9.m3u8',
                })
            )
        ).toMatchObject({
            sourceType: 'm3u',
            streamUrl: 'http://stream.invalid/9.m3u8',
            channelId: 'channel-9',
        });
    });

    it('builds the Stalker row with the stored item and radio flag', () => {
        const stalkerItem = { id: '55', radio: '1' };
        expect(
            recentLiveCollectionItem(
                recent({
                    source: 'stalker',
                    xtream_id: '55',
                    stalker_item: stalkerItem,
                })
            )
        ).toMatchObject({
            uid: 'stalker::source-a::55',
            stalkerId: '55',
            stalkerItem,
            radio: 'true',
        });
    });

    it('rejects rows without a usable id', () => {
        expect(recentLiveCollectionItem(recent({ xtream_id: '' }))).toBeNull();
        expect(recentLiveCollectionItem(recent({ xtream_id: 0 }))).toBeNull();
        expect(recentLiveCollectionItem(recent({ type: 'movie' }))).toBeNull();
    });
});

describe('DashboardDataService.toggleRecentLiveFavorite', () => {
    const createService = (favorites: PortalFavoriteItem[]) => {
        const addFavorite = jest.fn().mockResolvedValue(true);
        const removeFavorite = jest.fn().mockResolvedValue(true);
        const reloadGlobalFavorites = jest.fn().mockResolvedValue(undefined);
        const service = Object.assign(
            Object.create(DashboardDataService.prototype),
            {
                collectionFavorites: { addFavorite, removeFavorite },
                reloadGlobalFavorites,
                liveFavoriteIdentities: signal(
                    buildLiveFavoriteIdentitySet(favorites)
                ),
            }
        ) as DashboardDataService;
        return { service, addFavorite, removeFavorite, reloadGlobalFavorites };
    };

    it('adds a channel that is not a favorite yet and reloads favorites', async () => {
        const { service, addFavorite, removeFavorite, reloadGlobalFavorites } =
            createService([]);

        expect(service.isRecentLiveItemFavorite(recent({}))).toBe(false);
        await service.toggleRecentLiveFavorite(recent({}));

        expect(addFavorite).toHaveBeenCalledWith(
            expect.objectContaining({ xtreamId: 101 })
        );
        expect(removeFavorite).not.toHaveBeenCalled();
        expect(reloadGlobalFavorites).toHaveBeenCalled();
    });

    it('removes a channel that already is a favorite', async () => {
        const { service, addFavorite, removeFavorite } = createService([
            favorite({}),
        ]);

        await service.toggleRecentLiveFavorite(recent({}));

        expect(removeFavorite).toHaveBeenCalled();
        expect(addFavorite).not.toHaveBeenCalled();
    });

    it('rejects when the row has no identity or the write is refused', async () => {
        const { service, addFavorite, reloadGlobalFavorites } = createService(
            []
        );
        await expect(
            service.toggleRecentLiveFavorite(recent({ xtream_id: '' }))
        ).rejects.toThrow();

        addFavorite.mockResolvedValueOnce(false);
        await expect(
            service.toggleRecentLiveFavorite(recent({}))
        ).rejects.toThrow();
        expect(reloadGlobalFavorites).not.toHaveBeenCalled();
    });
});
