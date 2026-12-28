import type { Playlist } from './playlist.interface';
import {
    PLAYLIST_REFRESH_CANCELLED_RESULT_TYPE,
    isPlaylistRefreshCancelledResult,
} from './playlist-refresh.interface';
import {
    readPlaylistRefreshResult,
    toPlaylistRefreshText,
} from './playlist-refresh-text';

const playlist = {
    _id: 'list',
    title: 'Aurora "One" \\ Спорт 🎬',
    playlist: {
        header: { attrs: {}, raw: '#EXTM3U' },
        items: [{ id: 'one', name: 'Éclair 体育', http: { referrer: '' } }],
    },
} as unknown as Playlist;

describe('playlist refresh result as text', () => {
    it('crosses as nothing but the document and reads back equal', () => {
        const text = toPlaylistRefreshText(playlist);

        expect(text).toEqual({ document: JSON.stringify(playlist) });
        expect(isPlaylistRefreshCancelledResult(text)).toBe(false);
        expect(readPlaylistRefreshResult(text)).toStrictEqual(playlist);
    });

    it('hands over the object when it cannot be turned into text', () => {
        const circular = { ...playlist } as Playlist & { self?: unknown };
        circular.self = circular;

        expect(toPlaylistRefreshText(circular)).toBe(circular);
    });

    it('returns an object and a cancelled result untouched', () => {
        const cancelled = {
            operationId: 'operation',
            type: PLAYLIST_REFRESH_CANCELLED_RESULT_TYPE,
        };

        expect(readPlaylistRefreshResult(playlist)).toBe(playlist);
        expect(readPlaylistRefreshResult(cancelled)).toBe(cancelled);
    });

    it.each(['{"url":"https://streams.example.test/secret', 'null', '{}'])(
        'refuses the text %s without quoting it',
        (document) => {
            expect(() => readPlaylistRefreshResult({ document })).toThrow(
                /^The refreshed playlist could not be read$/
            );
        }
    );
});
