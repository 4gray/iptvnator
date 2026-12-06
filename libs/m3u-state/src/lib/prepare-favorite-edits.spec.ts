import { prepareM3uFavoriteEdits } from './prepare-favorite-edits';

jest.mock('./favorites.effect-handler', () => {
    throw new Error('Synthetic favorite chunk unavailable');
});

it('allows M3U navigation to continue after a favorite edit chunk fails to load', async () => {
    await expect(prepareM3uFavoriteEdits()).resolves.toBeUndefined();
});
