import {
    APP_PLAYLIST_SPLIT_READ,
    APP_PLAYLIST_TEXT_WRITE_REJECTED,
    type Playlist,
} from '@iptvnator/shared/interfaces';
import { withPlaylistTextTransfer } from './playlist-text-transfer-store';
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

            expect(withPlaylistTextTransfer(api)).toBe(api);
        }
    );

    it('reads a playlist in two parts and hands it over whole', async () => {
        const api = bridge(true);
        const store = withPlaylistTextTransfer(api);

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
        const store = withPlaylistTextTransfer(api);

        await expect(store.dbGetAppState('key')).resolves.toBe('state');
        expect(api.dbGetAppState).toHaveBeenCalledWith('key');
        expect(typeof store.dbGetM3uDocumentMeta).toBe('function');
        expect('dbGetM3uDocumentMeta' in store).toBe(true);
        expect('dbMutateAppPlaylist' in store).toBe(false);
    });

    it('keeps the bridge methods and the two-part read in a copy of the store', async () => {
        // Source sync copies the local store before it guards a method.
        const api = bridge(true);
        const copy = { ...withPlaylistTextTransfer(api) };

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

        expect(withPlaylistTextTransfer(api)).toBe(
            withPlaylistTextTransfer(api)
        );
        expect(withPlaylistTextTransfer(bridge(true))).not.toBe(
            withPlaylistTextTransfer(api)
        );
    });
});

describe('local store with the playlist save as text', () => {
    const playlist = {
        _id: 'list',
        title: 'Synthetic list',
        playlist: { items: [{ id: 'aurora' }, { id: 'borealis' }] },
    } as unknown as Playlist;
    const asText = {
        _id: 'list',
        document: JSON.stringify(playlist),
        channels: 2,
    };

    function bridge(textPlaylistWriteEnabled?: boolean, extra = {}) {
        // Frozen like the object the preload exposes to the page.
        return Object.freeze({
            textPlaylistWriteEnabled,
            dbUpsertAppPlaylist: jest.fn().mockResolvedValue({ success: true }),
            dbGetAppState: jest.fn().mockResolvedValue('state'),
            dbGetM3uDocumentMeta: jest.fn(),
            ...extra,
        }) as unknown as PlaylistDocumentStore & {
            dbUpsertAppPlaylist: jest.Mock;
        };
    }

    it.each([undefined, false])(
        'is the bridge itself when the save is not offered (%s)',
        (flag) => {
            const api = bridge(flag);

            expect(withPlaylistTextTransfer(api)).toBe(api);
        }
    );

    it('saves a playlist as text through the same bridge method', async () => {
        const api = bridge(true);
        const store = withPlaylistTextTransfer(api);

        await expect(store.dbUpsertAppPlaylist(playlist)).resolves.toEqual({
            success: true,
        });
        await store.dbUpsertAppPlaylist(playlist, 'operation-1');

        expect(api.dbUpsertAppPlaylist.mock.calls).toEqual([
            [asText],
            [asText, 'operation-1'],
        ]);
    });

    it('saves the object when the worker asks for it', async () => {
        const api = bridge(true);
        api.dbUpsertAppPlaylist
            .mockResolvedValueOnce(APP_PLAYLIST_TEXT_WRITE_REJECTED)
            .mockResolvedValueOnce({ success: true });

        await expect(
            withPlaylistTextTransfer(api).dbUpsertAppPlaylist(playlist)
        ).resolves.toEqual({ success: true });

        expect(api.dbUpsertAppPlaylist.mock.calls).toEqual([
            [asText],
            [playlist],
        ]);
    });

    it('sends saves in the order they were asked for', async () => {
        const api = bridge(true);
        const store = withPlaylistTextTransfer(api);
        const second = { ...playlist, title: 'Renamed' } as Playlist;

        // Not awaited in between: the helper loads on the first save.
        await Promise.all([
            store.dbUpsertAppPlaylist(playlist),
            store.dbUpsertAppPlaylist(second),
        ]);

        expect(
            api.dbUpsertAppPlaylist.mock.calls.map(
                ([write]) => JSON.parse(write.document).title
            )
        ).toEqual(['Synthetic list', 'Renamed']);
    });

    it('keeps every other method and capability of the bridge', async () => {
        const api = bridge(true);
        const store = withPlaylistTextTransfer(api);

        await expect(store.dbGetAppState('key')).resolves.toBe('state');
        expect(api.dbGetAppState).toHaveBeenCalledWith('key');
        expect('dbGetM3uDocumentMeta' in store).toBe(true);
        expect('dbMutateAppPlaylist' in store).toBe(false);
    });

    it('keeps the bridge methods and the text save in a copy of the store', async () => {
        // Source sync copies the local store before it guards a method.
        const api = bridge(true);
        const copy = { ...withPlaylistTextTransfer(api) };

        expect(Object.keys(copy).sort()).toEqual(Object.keys(api).sort());
        await copy.dbUpsertAppPlaylist(playlist);

        expect(api.dbUpsertAppPlaylist).toHaveBeenCalledWith(asText);
    });

    it('builds one store per bridge', () => {
        const api = bridge(true);

        expect(withPlaylistTextTransfer(api)).toBe(
            withPlaylistTextTransfer(api)
        );
        expect(withPlaylistTextTransfer(bridge(true))).not.toBe(
            withPlaylistTextTransfer(api)
        );
    });

    it('offers the two-part read beside it, each under its own switch', async () => {
        const api = bridge(true, {
            splitPlaylistReadEnabled: true,
            dbGetAppPlaylist: jest.fn().mockResolvedValue({
                playlist: { _id: 'list', playlist: { items: [] } },
                document: JSON.stringify(playlist),
                channels: 2,
            }),
        }) as ReturnType<typeof bridge> & { dbGetAppPlaylist: jest.Mock };
        const store = withPlaylistTextTransfer(api);

        expect(store).toBe(withPlaylistTextTransfer(api));
        await expect(store.dbGetAppPlaylist('list')).resolves.toEqual({
            _id: 'list',
            playlist: playlist.playlist,
        });
        await store.dbUpsertAppPlaylist(playlist);

        expect(api.dbGetAppPlaylist).toHaveBeenCalledWith(
            'list',
            undefined,
            APP_PLAYLIST_SPLIT_READ
        );
        expect(api.dbUpsertAppPlaylist).toHaveBeenCalledWith(asText);
    });
});
