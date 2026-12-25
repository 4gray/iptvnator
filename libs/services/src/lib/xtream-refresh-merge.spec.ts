import type { PlaylistMeta } from '@iptvnator/shared/interfaces';
import { xtreamCatalogInvalidation } from './xtream-refresh-merge';

const startupCondition = { playlistId: 'playlist-1' };
jest.mock('./xtream-catalog-commit.service', () => ({
    xtreamStartupRefreshCondition: jest.fn(() => startupCondition),
}));

describe('xtreamCatalogInvalidation', () => {
    const playlist = { _id: 'playlist-1' } as PlaylistMeta;

    afterEach(() => {
        localStorage.removeItem('iptvnator.xtreamRefreshMerge');
        jest.restoreAllMocks();
    });

    it('keeps the rows of a manual refresh', () => {
        expect(
            xtreamCatalogInvalidation(playlist, ['live', 'movie'], false)
        ).toEqual({
            contentTypes: ['live', 'movie'],
            startupCondition: undefined,
            retainRows: true,
        });
    });

    it('replaces the rows of the startup refresh under its own condition', () => {
        expect(xtreamCatalogInvalidation(playlist, ['live'], true)).toEqual({
            contentTypes: ['live'],
            startupCondition,
            retainRows: false,
        });
    });

    it('replaces the rows while the kill switch is off', () => {
        localStorage.setItem('iptvnator.xtreamRefreshMerge', 'off');

        expect(
            xtreamCatalogInvalidation(playlist, ['series'], false).retainRows
        ).toBe(false);
    });

    it('keeps the rows when the stored switch cannot be read', () => {
        jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
            throw new Error('Storage is not available.');
        });

        expect(
            xtreamCatalogInvalidation(playlist, ['series'], false).retainRows
        ).toBe(true);
    });
});
