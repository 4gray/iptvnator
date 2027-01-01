import {
    APP_PLAYLIST_TEXT_WRITE_REJECTED,
    isAppPlaylistTextWrite,
    parseAppPlaylistTextWrite,
    toAppPlaylistTextWrite,
    writeAppPlaylist,
    type AppPlaylistTextWrite,
    type AppPlaylistWriteBridge,
} from './app-playlist-text-write';
import type { Playlist } from './playlist.interface';

const channels = [
    { id: 'aurora', name: 'Aurora "A"', url: 'https://streams.example.test/a' },
    {
        id: 'borealis',
        name: 'Bor\u00e9alis',
        url: 'https://streams.example.test/b',
    },
];

function m3u(extra: Record<string, unknown> = {}): Playlist {
    return {
        _id: 'list',
        title: 'Synthetic list',
        count: 2,
        favorites: ['https://streams.example.test/a'],
        playlist: { header: { raw: '#EXTM3U' }, items: channels, tail: 1 },
        ...extra,
    } as unknown as Playlist;
}

function bridge(
    answers: unknown[],
    textPlaylistWriteEnabled?: boolean
): AppPlaylistWriteBridge & { dbUpsertAppPlaylist: ReturnType<typeof vi.fn> } {
    const dbUpsertAppPlaylist = vi.fn();
    for (const answer of answers) {
        if (answer instanceof Error)
            dbUpsertAppPlaylist.mockRejectedValueOnce(answer);
        else dbUpsertAppPlaylist.mockResolvedValueOnce(answer);
    }
    return { textPlaylistWriteEnabled, dbUpsertAppPlaylist };
}

describe('playlist save as text', () => {
    it('hands the whole playlist over as one text with its id and channel count', () => {
        const write = toAppPlaylistTextWrite(m3u());

        expect(write).toEqual({
            _id: 'list',
            document: JSON.stringify(m3u()),
            channels: 2,
        });
        expect(isAppPlaylistTextWrite(write)).toBe(true);
    });

    it('gives the worker back the playlist the page serialized', () => {
        const write = toAppPlaylistTextWrite(m3u()) as AppPlaylistTextWrite;
        const parsed = parseAppPlaylistTextWrite(write);

        expect(parsed).toEqual(m3u());
        // Same key order, so the stored document is the same text as when
        // the object itself reaches the worker.
        expect(JSON.stringify(parsed)).toBe(JSON.stringify(m3u()));
    });

    it('counts no channels for a playlist that has none', () => {
        const portal = { _id: 'portal', title: 'Portal' } as Playlist;
        const write = toAppPlaylistTextWrite(portal) as AppPlaylistTextWrite;

        expect(write).toEqual({
            _id: 'portal',
            document: '{"_id":"portal","title":"Portal"}',
            channels: 0,
        });
        expect(parseAppPlaylistTextWrite(write)).toEqual(portal);
    });

    it('leaves a playlist that cannot be text to the object save', () => {
        const cyclic = m3u();
        (cyclic as unknown as { self: unknown }).self = cyclic;

        expect(toAppPlaylistTextWrite(cyclic)).toBeNull();
        expect(toAppPlaylistTextWrite(m3u({ _id: undefined }))).toBeNull();
        expect(toAppPlaylistTextWrite(m3u({ _id: '' }))).toBeNull();
        expect(
            toAppPlaylistTextWrite(m3u({ toJSON: () => undefined }))
        ).toBeNull();
    });

    it('does not take a playlist for a text save', () => {
        expect(isAppPlaylistTextWrite(m3u())).toBe(false);
        // A playlist that happens to carry the same keys has more of them.
        expect(
            isAppPlaylistTextWrite(m3u({ document: '{}', channels: 2 }))
        ).toBe(false);
        expect(isAppPlaylistTextWrite({ _id: 'list', document: '{}' })).toBe(
            false
        );
        expect(
            isAppPlaylistTextWrite({ _id: 'list', document: {}, channels: 0 })
        ).toBe(false);
        expect(isAppPlaylistTextWrite(null)).toBe(false);
        expect(isAppPlaylistTextWrite('{"_id":"list"}')).toBe(false);
    });

    it.each([
        ['broken text', '{"_id":"list","playlist":{"items":[', 2],
        ['another playlist', JSON.stringify(m3u({ _id: 'other' })), 2],
        ['another channel count', JSON.stringify(m3u()), 3],
        ['a list', '[]', 0],
        ['a bare value', '"list"', 0],
        ['nothing', 'null', 0],
    ])('refuses a text that holds %s', (_label, document, counted) => {
        expect(
            parseAppPlaylistTextWrite({
                _id: 'list',
                document,
                channels: counted,
            })
        ).toBeNull();
    });

    it('saves the object as before when the bridge does not offer text', async () => {
        for (const flag of [undefined, false]) {
            const api = bridge([{ success: true }, { success: true }], flag);

            await expect(writeAppPlaylist(api, m3u())).resolves.toEqual({
                success: true,
            });
            await writeAppPlaylist(api, m3u(), 'operation-1');

            // The same arguments as a direct call, with no extra ones.
            expect(api.dbUpsertAppPlaylist.mock.calls).toEqual([
                [m3u()],
                [m3u(), 'operation-1'],
            ]);
        }
    });

    it('saves through the same bridge method with the playlist as text', async () => {
        const api = bridge([{ success: true }, { success: true }], true);
        const write = toAppPlaylistTextWrite(m3u());

        await expect(writeAppPlaylist(api, m3u())).resolves.toEqual({
            success: true,
        });
        await writeAppPlaylist(api, m3u(), 'operation-1');

        expect(api.dbUpsertAppPlaylist.mock.calls).toEqual([
            [write],
            [write, 'operation-1'],
        ]);
    });

    it('saves the object when the worker asks for it', async () => {
        const api = bridge(
            [APP_PLAYLIST_TEXT_WRITE_REJECTED, { success: true }],
            true
        );

        await expect(
            writeAppPlaylist(api, m3u(), 'operation-1')
        ).resolves.toEqual({ success: true });

        expect(api.dbUpsertAppPlaylist.mock.calls).toEqual([
            [toAppPlaylistTextWrite(m3u()), 'operation-1'],
            [m3u(), 'operation-1'],
        ]);
    });

    it('saves the object when the playlist cannot be text', async () => {
        const api = bridge([{ success: true }], true);
        const cyclic = m3u();
        (cyclic as unknown as { self: unknown }).self = cyclic;

        await writeAppPlaylist(api, cyclic);

        expect(api.dbUpsertAppPlaylist.mock.calls).toEqual([[cyclic]]);
    });

    it('does not repeat a save that failed', async () => {
        const failure = new Error('disk full');
        const api = bridge([failure], true);

        await expect(writeAppPlaylist(api, m3u())).rejects.toBe(failure);

        expect(api.dbUpsertAppPlaylist).toHaveBeenCalledTimes(1);
    });

    it('calls the save as a method of the bridge', async () => {
        const seen: unknown[] = [];
        const api = {
            textPlaylistWriteEnabled: true,
            async dbUpsertAppPlaylist(this: unknown) {
                seen.push(this);
                return { success: true };
            },
        };

        await writeAppPlaylist(api, m3u());

        expect(seen).toEqual([api]);
    });
});
