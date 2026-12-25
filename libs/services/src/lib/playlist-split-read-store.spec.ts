import { APP_PLAYLIST_SPLIT_READ } from '@iptvnator/shared/interfaces';
import { withSplitPlaylistRead } from './playlist-split-read-store';
import type { PlaylistDocumentStore } from './playlist-storage-backend';

describe('local store with the two-part playlist read', () => {
    const channels = [{ id: 'aurora', name: 'Aurora' }];
    const parts = () => ({
        playlist: { _id: 'list', playlist: { items: [] } },
        document: JSON.stringify({
            _id: 'list',
            playlist: { items: channels },
        }),
        channels: channels.length,
    });

    function bridge(splitPlaylistReadEnabled?: boolean) {
        // Frozen like the object the preload exposes to the page.
        return Object.freeze({
            splitPlaylistReadEnabled,
            dbGetAppPlaylist: jest.fn().mockResolvedValue(parts()),
            dbGetAppState: jest.fn().mockResolvedValue('state'),
            dbGetM3uDocumentMeta: jest.fn(),
        }) as unknown as PlaylistDocumentStore & {
            dbGetAppPlaylist: jest.Mock;
        };
    }

    it.each([undefined, false])(
        'is the bridge itself when the read is not offered (%s)',
        (flag) => {
            const api = bridge(flag);

            expect(withSplitPlaylistRead(api)).toBe(api);
        }
    );

    it('reads a playlist in two parts and hands it over whole', async () => {
        const api = bridge(true);
        const store = withSplitPlaylistRead(api);

        await expect(store.dbGetAppPlaylist('list')).resolves.toEqual({
            _id: 'list',
            playlist: { items: channels },
        });
        await store.dbGetAppPlaylist('list', 'operation-1');

        expect(api.dbGetAppPlaylist.mock.calls).toEqual([
            ['list', undefined, APP_PLAYLIST_SPLIT_READ],
            ['list', 'operation-1', APP_PLAYLIST_SPLIT_READ],
        ]);
    });

    it('keeps every other method and capability of the bridge', async () => {
        const api = bridge(true);
        const store = withSplitPlaylistRead(api);

        await expect(store.dbGetAppState('key')).resolves.toBe('state');
        expect(api.dbGetAppState).toHaveBeenCalledWith('key');
        expect(typeof store.dbGetM3uDocumentMeta).toBe('function');
        expect('dbGetM3uDocumentMeta' in store).toBe(true);
        expect('dbMutateAppPlaylist' in store).toBe(false);
    });

    it('keeps the bridge methods and the two-part read in a copy of the store', async () => {
        // Source sync copies the local store before it guards a method.
        const api = bridge(true);
        const copy = { ...withSplitPlaylistRead(api) };

        expect(Object.keys(copy).sort()).toEqual(Object.keys(api).sort());
        expect(typeof copy.dbGetAppState?.bind(copy)).toBe('function');
        await expect(copy.dbGetAppPlaylist('list')).resolves.toEqual({
            _id: 'list',
            playlist: { items: channels },
        });
        expect(api.dbGetAppPlaylist).toHaveBeenCalledWith(
            'list',
            undefined,
            APP_PLAYLIST_SPLIT_READ
        );
    });

    it('builds one store per bridge', () => {
        const api = bridge(true);

        expect(withSplitPlaylistRead(api)).toBe(withSplitPlaylistRead(api));
        expect(withSplitPlaylistRead(bridge(true))).not.toBe(
            withSplitPlaylistRead(api)
        );
    });
});
