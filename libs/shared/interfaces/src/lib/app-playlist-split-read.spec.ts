import {
    APP_PLAYLIST_SPLIT_READ,
    joinAppPlaylistSplitRead,
    readAppPlaylist,
    type AppPlaylistReadBridge,
    type AppPlaylistSplitRead,
} from './app-playlist-split-read';
import type { Playlist } from './playlist.interface';

const channels = [
    { id: 'aurora', name: 'Aurora', url: 'https://streams.example.test/a' },
    { id: 'borealis', name: 'Borealis', url: 'https://streams.example.test/b' },
];

function whole(): Playlist {
    return {
        _id: 'list',
        title: 'Synthetic list',
        playlist: { header: { raw: '#EXTM3U' }, items: channels, tail: 1 },
        count: 2,
    } as unknown as Playlist;
}

/** The two parts the worker would answer with for `whole()`. */
function parts(
    document = JSON.stringify(whole()),
    counted = channels.length
): AppPlaylistSplitRead {
    const playlist = whole();
    (playlist.playlist as unknown as { items: unknown[] }).items = [];
    return { playlist, document, channels: counted };
}

function bridge(
    answer: unknown,
    splitPlaylistReadEnabled?: boolean
): AppPlaylistReadBridge & { dbGetAppPlaylist: ReturnType<typeof vi.fn> } {
    return {
        splitPlaylistReadEnabled,
        dbGetAppPlaylist: vi.fn().mockResolvedValue(answer),
    };
}

describe('two-part playlist read', () => {
    it('puts the channels back where the document has them', () => {
        const joined = joinAppPlaylistSplitRead(parts());

        expect(joined).toEqual(whole());
        // Same key order, so a caller that serializes the playlist sees
        // the text it saw before.
        expect(JSON.stringify(joined)).toBe(JSON.stringify(whole()));
    });

    it('returns a playlist that needs no channels as it is', () => {
        const playlist = { _id: 'portal', title: 'Portal' } as Playlist;

        expect(
            joinAppPlaylistSplitRead({
                playlist,
                document: null,
                channels: null,
            })
        ).toBe(playlist);
    });

    it('does not join channels the database counted differently', () => {
        expect(joinAppPlaylistSplitRead(parts(undefined, 3))).toBeNull();
        expect(
            joinAppPlaylistSplitRead(parts('{"playlist":{"items":[]}}', 0))
        ).toEqual({ ...whole(), playlist: { ...whole().playlist, items: [] } });
    });

    it.each([
        ['text that is not JSON', '{"playlist":'],
        ['a document without channels', '{"playlist":{}}'],
        ['channels that are not a list', '{"playlist":{"items":{}}}'],
        ['a document that is not an object', 'null'],
    ])('does not join %s', (_name, document) => {
        expect(joinAppPlaylistSplitRead(parts(document))).toBeNull();
    });

    it('does not join a playlist that has no place for channels', () => {
        const answer = parts();
        delete (answer.playlist as { playlist?: unknown }).playlist;

        expect(joinAppPlaylistSplitRead(answer)).toBeNull();
    });

    it.each([undefined, false])(
        'reads the playlist whole when the bridge does not offer the parts (%s)',
        async (flag) => {
            const api = bridge(whole(), flag);

            await expect(readAppPlaylist(api, 'list')).resolves.toEqual(
                whole()
            );
            await readAppPlaylist(api, 'list', 'operation-1');

            // The instrumentation-only argument is passed only when given.
            expect(api.dbGetAppPlaylist.mock.calls).toEqual([
                ['list'],
                ['list', 'operation-1'],
            ]);
        }
    );

    it('asks for the parts through the same bridge method and joins them', async () => {
        const api = bridge(parts(), true);

        await expect(
            readAppPlaylist(api, 'list', 'operation-1')
        ).resolves.toEqual(whole());

        expect(api.dbGetAppPlaylist.mock.calls).toEqual([
            ['list', 'operation-1', APP_PLAYLIST_SPLIT_READ],
        ]);
        expect(APP_PLAYLIST_SPLIT_READ).toEqual({ split: true });
    });

    it('answers null for a playlist that does not exist', async () => {
        const api = bridge(null, true);

        await expect(readAppPlaylist(api, 'gone')).resolves.toBeNull();
        expect(api.dbGetAppPlaylist).toHaveBeenCalledTimes(1);
    });

    it('reads the playlist whole when the parts do not fit', async () => {
        const api = bridge(undefined, true);
        api.dbGetAppPlaylist
            .mockResolvedValueOnce(parts('{"playlist":'))
            .mockResolvedValueOnce(whole());

        await expect(readAppPlaylist(api, 'list')).resolves.toEqual(whole());

        expect(api.dbGetAppPlaylist.mock.calls).toEqual([
            ['list', undefined, APP_PLAYLIST_SPLIT_READ],
            ['list'],
        ]);
    });
});
