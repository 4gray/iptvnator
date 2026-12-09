import { firstValueFrom, of } from 'rxjs';
import type { Playlist } from '@iptvnator/shared/interfaces';
import { PlaylistsService } from './playlists.service';
import { setActivePersonalScope } from './profiles/active-scope';

const mutation = {
    kind: 'add' as const,
    url: 'https://streams.example.test/a',
    channelId: 'legacy',
};
function fixture(compact = true) {
    const row = {
        _id: 'synthetic',
        favorites: ['neighbor'],
        playlist: { items: [{ url: mutation.url }] },
    } as Playlist;
    const native = jest.fn(async () => ({
        _id: row._id,
        favorites: ['neighbor', mutation.url],
    }));
    const bridge = {
        active: () => false,
        mutate: jest.fn(async () => null as Playlist | null),
    };
    const get = jest.fn(() => of(row));
    const persist = jest.fn(async (value: Playlist) => value);
    const migrated = jest.fn(async () => undefined);
    const service = Object.assign(Object.create(PlaylistsService.prototype), {
        playlistWriteQueues: new Map(),
        deletingAll: Promise.resolve(),
        resets: 0,
        favoriteSync: bridge,
        getPlaylistById: get,
        persistPlaylistMutation: persist,
        ensureElectronPlaylistMigrations: migrated,
        storageBackend: {
            compactM3uFavoritesStore: () =>
                compact ? { dbMutateM3uFavorites: native } : null,
        },
    }) as PlaylistsService;
    return { service, native, bridge, get, persist, migrated, row };
}
afterEach(() => setActivePersonalScope('shared'));

it('uses only identity/intent and returns membership without a full playlist read', async () => {
    const f = fixture();
    expect(
        await firstValueFrom(
            f.service.mutateM3uFavorites('synthetic', mutation)
        )
    ).toEqual({ _id: 'synthetic', favorites: ['neighbor', mutation.url] });
    expect(f.native).toHaveBeenCalledWith('synthetic', mutation);
    expect(f.get).not.toHaveBeenCalled();
    expect(f.persist).not.toHaveBeenCalled();
    expect(f.bridge.mutate).not.toHaveBeenCalled();
    expect(() => f.service.mutateM3uFavorites('', mutation)).toThrow(
        'Playlist ID is required'
    );
});
it('keeps the existing full path for old/disabled bridges, IndexedDB and server authority', async () => {
    const f = fixture(false);
    await firstValueFrom(f.service.mutateM3uFavorites('synthetic', mutation));
    expect(f.native).not.toHaveBeenCalled();
    expect(f.persist).toHaveBeenCalledWith({
        ...f.row,
        favorites: ['neighbor', mutation.url],
    });
});
it('preserves active sync projection/outbox authority instead of mutating the household', async () => {
    const f = fixture();
    f.bridge.active = () => true;
    f.bridge.mutate.mockResolvedValue({ ...f.row, favorites: ['projected'] });
    expect(
        (
            await firstValueFrom(
                f.service.mutateM3uFavorites('synthetic', mutation)
            )
        ).favorites
    ).toEqual(['projected']);
    expect(f.native).not.toHaveBeenCalled();
    expect(f.persist).not.toHaveBeenCalled();
});
it('never falls back to household writes for an unsupported personal profile', async () => {
    const f = fixture();
    setActivePersonalScope('profile:synthetic');
    await expect(
        firstValueFrom(f.service.mutateM3uFavorites('synthetic', mutation))
    ).rejects.toThrow();
    expect(f.native).not.toHaveBeenCalled();
    expect(f.persist).not.toHaveBeenCalled();
});
it('rechecks the originating profile after migration and rejects a switched owner', async () => {
    const f = fixture();
    f.migrated.mockImplementation(async () => {
        setActivePersonalScope('profile:synthetic');
    });
    await expect(
        firstValueFrom(f.service.mutateM3uFavorites('synthetic', mutation))
    ).rejects.toThrow('profile has changed');
    expect(f.native).not.toHaveBeenCalled();
});
it('joins existing playlist writes and releases the queue after an error', async () => {
    const f = fixture();
    let release!: () => void;
    const queue = f.service as unknown as {
        serializePlaylistWrite: (
            id: string,
            operation: () => Promise<void>
        ) => ReturnType<typeof of>;
    };
    const earlier = firstValueFrom(
        queue.serializePlaylistWrite(
            'synthetic',
            () =>
                new Promise<void>((resolve) => {
                    release = resolve;
                })
        )
    );
    f.native.mockRejectedValueOnce(new Error('synthetic write failed'));
    const failed = firstValueFrom(
        f.service.mutateM3uFavorites('synthetic', mutation)
    );
    const failure = expect(failed).rejects.toThrow('synthetic write failed');
    const next = firstValueFrom(
        f.service.mutateM3uFavorites('synthetic', {
            kind: 'remove',
            url: mutation.url,
        })
    );
    await Promise.resolve();
    expect(f.native).not.toHaveBeenCalled();
    release();
    await earlier;
    await failure;
    await next;
    expect(f.native.mock.calls).toEqual([
        ['synthetic', mutation],
        ['synthetic', { kind: 'remove', url: mutation.url }],
    ]);
});
