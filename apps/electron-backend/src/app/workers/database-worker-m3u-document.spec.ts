import {
    getM3uDocumentMeta,
    saveM3uDocumentMeta,
} from '../database/operations/m3u-document-meta.operations';
import { mutateM3uFavorites } from '../database/operations/m3u-favorites.operations';
import { touchM3uHistory } from '../database/operations/m3u-history.operations';
import {
    executeM3uDocumentOperation,
    isM3uDocumentOperation,
} from './database-worker-m3u-document';

jest.mock('../database/operations/m3u-document-meta.operations', () => ({
    getM3uDocumentMeta: jest.fn(() => 'meta'),
    saveM3uDocumentMeta: jest.fn(() => 'saved'),
}));
jest.mock('../database/operations/m3u-favorites.operations', () => ({
    mutateM3uFavorites: jest.fn(() => 'favorites'),
}));
jest.mock('../database/operations/m3u-history.operations', () => ({
    touchM3uHistory: jest.fn(() => 'history'),
}));

describe('M3U document operations of the database worker', () => {
    const db = {} as never;

    it('recognises only its own operations', () => {
        expect(isM3uDocumentOperation('DB_GET_M3U_DOCUMENT_META')).toBe(true);
        expect(isM3uDocumentOperation('DB_GET_APP_PLAYLISTS')).toBe(false);
        // An inherited property name is not an operation.
        expect(isM3uDocumentOperation('toString')).toBe(false);
    });

    it('passes each payload to its operation', () => {
        const playlist = { _id: 'playlist-1' };
        expect(
            executeM3uDocumentOperation(db, 'DB_MUTATE_M3U_FAVORITES', {
                playlistId: 'playlist-1',
                mutation: 'mutation',
            })
        ).toBe('favorites');
        expect(mutateM3uFavorites).toHaveBeenCalledWith(
            db,
            'playlist-1',
            'mutation'
        );

        expect(
            executeM3uDocumentOperation(db, 'DB_TOUCH_M3U_HISTORY', {
                playlistId: 'playlist-1',
                item: 'item',
            })
        ).toBe('history');
        expect(touchM3uHistory).toHaveBeenCalledWith(db, 'playlist-1', 'item');

        expect(
            executeM3uDocumentOperation(db, 'DB_GET_M3U_DOCUMENT_META', {
                playlistId: 'playlist-1',
            })
        ).toBe('meta');
        expect(getM3uDocumentMeta).toHaveBeenCalledWith(db, 'playlist-1');

        expect(
            executeM3uDocumentOperation(db, 'DB_SAVE_M3U_DOCUMENT_META', {
                playlist,
            })
        ).toBe('saved');
        expect(saveM3uDocumentMeta).toHaveBeenCalledWith(db, playlist);
    });
});
