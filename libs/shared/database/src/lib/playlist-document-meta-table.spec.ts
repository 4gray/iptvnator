import { parseAppPlaylist } from './app-playlist-codec';
import {
    mergeDocumentMeta,
    withoutPlaylistItems,
} from './playlist-document-meta-table';
import type * as schema from './schema';

describe('playlist document fields', () => {
    const items = [{ name: 'Synthetic channel' }];

    it('leaves out the channels and nothing else', () => {
        const document = {
            title: 'Synthetic list',
            playlist: { header: { raw: '#EXTM3U' }, items },
        };

        expect(withoutPlaylistItems(document)).toEqual({
            title: 'Synthetic list',
            playlist: { header: { raw: '#EXTM3U' } },
        });
        expect(document.playlist.items).toBe(items);
        const portal = { title: 'Synthetic portal' };
        expect(withoutPlaylistItems(portal)).toBe(portal);
        const empty = { playlist: { header: {} } };
        expect(withoutPlaylistItems(empty)).toBe(empty);
    });

    it('takes every field from the saved fields and the channels from the document', () => {
        expect(
            mergeDocumentMeta(
                {
                    title: 'Old',
                    removed: true,
                    playlist: { header: { raw: 'old' }, items },
                },
                { title: 'New', playlist: { header: { raw: 'new' } } }
            )
        ).toEqual({
            title: 'New',
            playlist: { header: { raw: 'new' }, items },
        });
    });

    it('never takes channels from the saved fields', () => {
        expect(
            mergeDocumentMeta(
                { playlist: { items } },
                { playlist: { items: [{ name: 'Stale' }] } }
            )
        ).toEqual({ playlist: { items } });
        expect(
            mergeDocumentMeta({}, { playlist: { items: [{ name: 'Stale' }] } })
        ).toEqual({ playlist: {} });
    });

    it('keeps the stored document when the saved fields are unusable', () => {
        const stored = { title: 'Old', playlist: { items } };

        expect(mergeDocumentMeta(stored, null)).toBe(stored);
        expect(mergeDocumentMeta(stored, ['x'])).toBe(stored);
        expect(mergeDocumentMeta(stored, 'x')).toBe(stored);
        expect(mergeDocumentMeta({ title: 'Old' }, { title: 'New' })).toEqual({
            title: 'New',
        });
    });

    it('is applied by the row codec, and ignored when it is not JSON', () => {
        const row = {
            id: 'list',
            name: 'Old',
            type: 'm3u-text',
            payload: JSON.stringify({
                title: 'Old',
                hiddenGroupTitles: ['Old group'],
                playlist: { items },
            }),
        } as schema.Playlist;
        jest.spyOn(console, 'warn').mockImplementation(() => undefined);

        expect(
            parseAppPlaylist(
                row,
                JSON.stringify({ title: 'New', hiddenGroupTitles: [] })
            )
        ).toMatchObject({
            title: 'New',
            hiddenGroupTitles: [],
            playlist: { items },
        });
        expect(parseAppPlaylist(row, '{broken')).toMatchObject({
            title: 'Old',
            hiddenGroupTitles: ['Old group'],
        });
        expect(parseAppPlaylist(row, null)).toMatchObject({ title: 'Old' });
        jest.restoreAllMocks();
    });
});
