import { TestBed } from '@angular/core/testing';
import type { UnifiedCollectionItem } from '@iptvnator/portal/shared/util';
import { FavoriteChannelFoldersService } from './favorite-channel-folders.service';
import { FavoriteVodListsService } from './favorite-vod-lists.service';
import { UnifiedCollectionDataService } from './unified-collection-data.service';
import { UnifiedFavoritesDataService } from './unified-favorites-data.service';
import { UnifiedRecentDataService } from './unified-recent-data.service';

describe('favorite channel assignments in unified collections', () => {
    const live: UnifiedCollectionItem = {
        uid: 'xtream::synthetic-source::live:11',
        sourceType: 'xtream',
        playlistId: 'synthetic-source',
        playlistName: 'Synthetic source',
        contentType: 'live',
        name: 'Synthetic channel',
        xtreamId: 11,
    };
    const movie: UnifiedCollectionItem = {
        ...live,
        uid: 'xtream::synthetic-source::movie:12',
        name: 'Synthetic movie',
        contentType: 'movie',
        xtreamId: 12,
    };
    const favoritesData = {
        getFavorites: jest.fn(),
        addFavorite: jest.fn(),
        removeFavorite: jest.fn(),
        clearFavorites: jest.fn(),
    };
    const recentData = {
        removeRecentItem: jest.fn(),
        getRecentItems: jest.fn(),
    };
    const folders = { unfile: jest.fn() };
    const lists = { forget: jest.fn() };
    let service: UnifiedCollectionDataService;

    beforeEach(async () => {
        jest.resetAllMocks();
        favoritesData.getFavorites.mockResolvedValue([live, movie]);
        TestBed.configureTestingModule({
            providers: [
                UnifiedCollectionDataService,
                {
                    provide: UnifiedFavoritesDataService,
                    useValue: favoritesData,
                },
                { provide: UnifiedRecentDataService, useValue: recentData },
                { provide: FavoriteChannelFoldersService, useValue: folders },
                { provide: FavoriteVodListsService, useValue: lists },
            ],
        });
        service = TestBed.inject(UnifiedCollectionDataService);
        await service.load({ mode: 'favorites', scope: 'all' });
    });

    it('refreshes in the background without the reload indicator and keeps rows on failure', async () => {
        jest.useFakeTimers();
        try {
            let finish!: (items: UnifiedCollectionItem[]) => void;
            favoritesData.getFavorites.mockReturnValueOnce(
                new Promise((resolve) => (finish = resolve))
            );
            const pending = service.load(
                { mode: 'favorites', scope: 'all' },
                { background: true }
            );
            jest.advanceTimersByTime(1000);
            expect(service.isLoading()).toBe(false);
            expect(service.isReloading()).toBe(false);
            expect(service.showReloadIndicator()).toBe(false);
            finish([movie]);
            await pending;
            expect(service.allItems()).toEqual([movie]);

            favoritesData.getFavorites.mockRejectedValueOnce(
                new Error('Synthetic sync read failure')
            );
            await service.load(
                { mode: 'favorites', scope: 'all' },
                { background: true }
            );
            expect(service.allItems()).toEqual([movie]);

            // A user-driven reload still shows the indicator past its grace.
            favoritesData.getFavorites.mockReturnValueOnce(
                new Promise((resolve) => (finish = resolve))
            );
            const visible = service.load({ mode: 'favorites', scope: 'all' });
            jest.advanceTimersByTime(1000);
            expect(service.showReloadIndicator()).toBe(true);
            finish([live, movie]);
            await visible;
            expect(service.showReloadIndicator()).toBe(false);
        } finally {
            jest.useRealTimers();
        }
    });

    it('treats a background load for another scope as a normal reload', async () => {
        favoritesData.getFavorites.mockRejectedValueOnce(
            new Error('Synthetic sync read failure')
        );
        await service.load(
            {
                mode: 'favorites',
                scope: 'playlist',
                playlistId: 'synthetic-source',
            },
            { background: true }
        );
        // The rows on screen belonged to the "all" scope: not kept as stale.
        expect(service.allItems()).toEqual([]);
    });

    it('keeps a favorite filed if removal fails and removes the row after a successful retry', async () => {
        const removalError = new Error('Synthetic provider failure');
        favoritesData.removeFavorite.mockRejectedValueOnce(removalError);
        await expect(service.removeItem('favorites', live)).rejects.toBe(
            removalError
        );
        expect(folders.unfile).not.toHaveBeenCalled();
        expect(service.favoriteUidSet().has(live.uid)).toBe(true);
        expect(service.allItems()).toEqual([live, movie]);

        folders.unfile.mockRejectedValueOnce(
            new Error('Synthetic folder storage failure')
        );
        await expect(
            service.removeItem('favorites', live)
        ).resolves.toBeUndefined();
        expect(folders.unfile).toHaveBeenCalledWith([live]);
        expect(service.favoriteUidSet().has(live.uid)).toBe(false);
        expect(service.allItems()).toEqual([movie]);
    });

    it('releases any previous channel assignment on ordinary toggles and bulk clearing', async () => {
        await service.toggleFavorite(live);
        expect(favoritesData.removeFavorite).toHaveBeenCalledWith(live);
        expect(service.favoriteUidSet().has(live.uid)).toBe(false);
        expect(folders.unfile).toHaveBeenCalledWith([live]);

        await service.toggleFavorite(live);
        expect(favoritesData.addFavorite).toHaveBeenCalledWith(live);
        expect(service.favoriteUidSet().has(live.uid)).toBe(true);
        expect(folders.unfile).toHaveBeenCalledTimes(2);

        await service.clearFavorites([live, movie]);
        expect(favoritesData.clearFavorites).toHaveBeenCalledWith([
            live,
            movie,
        ]);
        expect(folders.unfile).toHaveBeenLastCalledWith([live]);
        expect(lists.forget).toHaveBeenCalledWith([movie]);
    });

    it('keeps assignments when a delayed mutation was canceled', async () => {
        favoritesData.removeFavorite.mockResolvedValueOnce(false);
        await service.toggleFavorite(live);
        expect(service.favoriteUidSet().has(live.uid)).toBe(true);

        favoritesData.clearFavorites.mockResolvedValueOnce(false);
        await expect(service.clearFavorites([live])).resolves.toBe(false);
        expect(folders.unfile).not.toHaveBeenCalled();
    });

    it('does not continue loading favorites or publish recent rows after the page is destroyed', async () => {
        let finish!: (items: UnifiedCollectionItem[]) => void;
        recentData.getRecentItems.mockReturnValueOnce(
            new Promise((resolve) => (finish = resolve))
        );
        const wasMounted = service.captureProfile();
        const pending = service.load({ mode: 'recent', scope: 'all' });
        TestBed.resetTestingModule();
        expect(wasMounted()).toBe(false);
        finish([movie]);
        await expect(pending).resolves.toBeNull();
        expect(favoritesData.getFavorites).toHaveBeenCalledTimes(1);
    });

    it.each(['remove', 'toggle', 'clear'] as const)(
        'ignores the outgoing profile’s successful %s after the same row loads for another profile',
        async (operation) => {
            let finish!: (value: boolean) => void;
            const save =
                operation === 'clear'
                    ? favoritesData.clearFavorites
                    : favoritesData.removeFavorite;
            save.mockReturnValueOnce(
                new Promise((resolve) => (finish = resolve))
            );
            const pending =
                operation === 'remove'
                    ? service.removeItem('favorites', live)
                    : operation === 'toggle'
                      ? service.toggleFavorite(live)
                      : service.clearFavorites([live]);

            service.resetForProfile();
            await service.load({ mode: 'favorites', scope: 'all' });
            finish(true);
            await pending;
            expect(service.allItems()).toEqual([live, movie]);
            expect(service.favoriteUidSet().has(live.uid)).toBe(true);
            expect(folders.unfile).not.toHaveBeenCalled();
        }
    );

    it('preserves channel assignments when removing recent channels or clearing film favorites', async () => {
        await service.removeItem('recent', live);
        expect(recentData.removeRecentItem).toHaveBeenCalledWith(live);
        await service.clearFavorites([movie]);
        expect(favoritesData.clearFavorites).toHaveBeenCalledWith([movie]);
        expect(folders.unfile).not.toHaveBeenCalled();
        expect(lists.forget).toHaveBeenCalledWith([movie]);
    });

    it('takes a removed film out of its lists and keeps them when the list storage fails', async () => {
        lists.forget.mockRejectedValueOnce(
            new Error('Synthetic list storage failure')
        );
        await expect(
            service.removeItem('favorites', movie)
        ).resolves.toBeUndefined();
        expect(lists.forget).toHaveBeenCalledWith([movie]);
        expect(folders.unfile).not.toHaveBeenCalled();
        expect(service.allItems()).toEqual([live]);
    });
});
