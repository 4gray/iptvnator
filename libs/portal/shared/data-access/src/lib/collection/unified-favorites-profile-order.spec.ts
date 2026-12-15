import { setActivePersonalScope } from '@iptvnator/services/profiles/active-scope';
import { UnifiedFavoritesDataService } from './unified-favorites-data.service';
const original = window.electron;
const reorder = jest.fn().mockResolvedValue(undefined);
beforeEach(() => {
    reorder.mockClear();
    window.electron = {
        dbReorderGlobalFavorites: reorder,
    } as unknown as Window['electron'];
});
afterEach(() => {
    setActivePersonalScope('shared');
    window.electron = original;
});

it.each(['bridge', 'order'] as const)(
    'rejects a retired reorder after a round trip during %s lookup',
    async (boundary) => {
        const service = Object.create(
            UnifiedFavoritesDataService.prototype
        ) as UnifiedFavoritesDataService;
        let finish!: (value: unknown) => void;
        const wait = new Promise((resolve) => (finish = resolve));
        const save = jest.fn().mockResolvedValue(undefined);
        Object.assign(service, {
            xtreamFavoritesBridge: () =>
                boundary === 'bridge' ? wait : Promise.resolve(undefined),
            getSavedOrder: () => wait,
            saveOrder: save,
        });
        const item = {
            uid: 'synthetic-movie',
            name: 'Synthetic movie',
            sourceType: 'xtream' as const,
            contentType: 'movie' as const,
            playlistId: 'xtream-1',
            playlistName: 'Synthetic source',
            xtreamId: 42,
            favoriteId: 77,
        };
        const pending = service.reorder([item], {
            scope: 'playlist',
            portalType: 'xtream',
            playlistId: 'xtream-1',
        });
        await Promise.resolve();
        setActivePersonalScope('profile:11111111-1111-4111-8111-111111111111');
        setActivePersonalScope('shared');
        finish(boundary === 'bridge' ? window.electron : []);
        await expect(pending).rejects.toThrow();
        expect(save).not.toHaveBeenCalled();
        expect(reorder).not.toHaveBeenCalled();
    }
);
