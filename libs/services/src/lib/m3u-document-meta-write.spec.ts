import { TestBed } from '@angular/core/testing';
import { firstValueFrom, of } from 'rxjs';
import type { Playlist } from '@iptvnator/shared/interfaces';
import { PlaylistStorageBackend } from './playlist-storage-backend';
import { PlaylistsService } from './playlists.service';
import { setActivePersonalScope } from './profiles/active-scope';
import { RuntimeCapabilitiesService } from './runtime-capabilities.service';

const url = 'https://streams.example.test/a';
const channels = { header: { raw: '#EXTM3U' }, items: [{ url }] };

function fixture(options: { covered?: boolean; store?: boolean } = {}) {
    const fields = {
        _id: 'synthetic',
        title: 'Synthetic list',
        favorites: [url],
        recentlyViewed: [
            { source: 'm3u', id: url, url, title: 'Synthetic channel' },
        ],
        hiddenGroupTitles: ['Old group'],
        playlist: { header: channels.header },
    } as unknown as Playlist;
    const whole = { ...fields, playlist: channels } as unknown as Playlist;
    const read = jest.fn(async () =>
        options.covered === false ? null : fields
    );
    const write = jest.fn(async () => ({ success: true as const }));
    const upsert = jest.fn(async (playlist: Playlist) => ({ playlist }));
    const get = jest.fn(() => of(whole));
    const sync = () => ({
        active: () => false,
        mutate: jest.fn(async () => null as Playlist | null),
        project: jest.fn(async (playlist: Playlist) => playlist),
    });
    const favoriteSync = sync();
    const historySync = sync();
    const service = Object.assign(Object.create(PlaylistsService.prototype), {
        playlistWriteQueues: new Map(),
        deletingAll: Promise.resolve(),
        resets: 0,
        startupMetas: [],
        favoriteSync,
        historySync,
        getPlaylistById: get,
        ensureElectronPlaylistMigrations: jest.fn(async () => undefined),
        storageBackend: {
            kind: () => 'electron',
            documentStore: () => ({ dbUpsertAppPlaylist: upsert }),
            compactM3uDocumentStore: () =>
                options.store === false
                    ? null
                    : {
                          dbGetM3uDocumentMeta: read,
                          dbSaveM3uDocumentMeta: write,
                      },
        },
    }) as PlaylistsService;
    return { service, read, write, upsert, get, favoriteSync, historySync };
}

afterEach(() => setActivePersonalScope('shared'));

it('saves a settings change without reading or writing the channels', async () => {
    const f = fixture();

    const saved = await firstValueFrom(
        f.service.updatePlaylistMeta({
            _id: 'synthetic',
            hiddenGroupTitles: ['Synthetic'],
        } as never)
    );

    expect(f.read).toHaveBeenCalledWith('synthetic');
    expect(f.write).toHaveBeenCalledWith(
        expect.objectContaining({
            _id: 'synthetic',
            title: 'Synthetic list',
            hiddenGroupTitles: ['Synthetic'],
            playlist: { header: channels.header },
        })
    );
    expect(saved.hiddenGroupTitles).toEqual(['Synthetic']);
    expect(f.get).not.toHaveBeenCalled();
    expect(f.upsert).not.toHaveBeenCalled();
    expect(
        (f.service as unknown as { startupMetas: unknown }).startupMetas
    ).toBe(null);
});

it('saves favorite and history changes the same way', async () => {
    const f = fixture();

    const favorites = await firstValueFrom(
        f.service.transformPlaylistFavorites('synthetic', () => [])
    );
    const history = await firstValueFrom(
        f.service.clearPlaylistRecentlyViewed('synthetic')
    );

    expect(favorites.favorites).toEqual([]);
    expect(history.recentlyViewed).toEqual([]);
    expect(f.write).toHaveBeenCalledTimes(2);
    expect(f.write).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({ favorites: [] })
    );
    expect(f.write).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({ recentlyViewed: [] })
    );
    expect(f.get).not.toHaveBeenCalled();
    expect(f.upsert).not.toHaveBeenCalled();
});

const reorder = (service: PlaylistsService) =>
    firstValueFrom(
        service.updatePlaylistPositions([
            { id: 'synthetic', changes: { position: 3 } },
        ])
    );

it('moves a source in custom order without reading or writing the channels', async () => {
    const f = fixture();

    const saved = await reorder(f.service);

    expect(f.write).toHaveBeenCalledTimes(1);
    expect(f.write).toHaveBeenCalledWith(
        expect.objectContaining({
            title: 'Synthetic list',
            favorites: [url],
            position: 3,
            playlist: { header: channels.header },
        })
    );
    expect(saved).toEqual([
        expect.objectContaining({ _id: 'synthetic', position: 3 }),
    ]);
    expect(f.get).not.toHaveBeenCalled();
    expect(f.upsert).not.toHaveBeenCalled();
});

it('moves a source with its whole document where the fields are not offered', async () => {
    const f = fixture({ store: false });

    await reorder(f.service);

    expect(f.upsert).toHaveBeenCalledWith(
        expect.objectContaining({ position: 3, playlist: channels })
    );
});

it('skips a moved source that no longer exists', async () => {
    const f = fixture({ covered: false });
    f.get.mockReturnValue(of(undefined as unknown as Playlist));

    expect(await reorder(f.service)).toEqual([null]);

    expect(f.write).not.toHaveBeenCalled();
    expect(f.upsert).not.toHaveBeenCalled();
});

it.each([
    ['the bridge is old or switched off', { store: false }],
    ['the playlist is not covered', { covered: false }],
])('writes the whole document when %s', async (_name, options) => {
    const f = fixture(options);

    await firstValueFrom(
        f.service.updatePlaylistMeta({
            _id: 'synthetic',
            hiddenGroupTitles: [],
        } as never)
    );

    expect(f.write).not.toHaveBeenCalled();
    expect(f.get).toHaveBeenCalledTimes(1);
    expect(f.upsert).toHaveBeenCalledWith(
        expect.objectContaining({ hiddenGroupTitles: [], playlist: channels })
    );
});

it('reads the whole document while a synced projection is the authority', async () => {
    const f = fixture();
    f.favoriteSync.active = () => true;
    f.historySync.active = () => true;

    await firstValueFrom(
        f.service.transformPlaylistFavorites('synthetic', () => [])
    );
    await firstValueFrom(f.service.clearPlaylistRecentlyViewed('synthetic'));

    expect(f.read).not.toHaveBeenCalled();
    expect(f.write).not.toHaveBeenCalled();
    expect(f.get).toHaveBeenCalledTimes(2);
    expect(f.upsert).toHaveBeenCalledTimes(2);
    for (const [playlist] of f.upsert.mock.calls) {
        expect(playlist.playlist).toBe(channels);
    }
});

it('writes the whole document, with its channels, when the save is refused', async () => {
    const f = fixture();
    f.write.mockResolvedValue(null as never);

    await firstValueFrom(
        f.service.updatePlaylistMeta({
            _id: 'synthetic',
            hiddenGroupTitles: [],
        } as never)
    );

    expect(f.get).toHaveBeenCalledTimes(1);
    expect(f.upsert).toHaveBeenCalledWith(
        expect.objectContaining({ hiddenGroupTitles: [], playlist: channels })
    );
});

it('refuses to write a document without its channel list whole', async () => {
    const f = fixture();
    const persist = (
        f.service as unknown as {
            persistPlaylistMutation: (playlist: Playlist) => Promise<Playlist>;
        }
    ).persistPlaylistMutation.bind(f.service);

    expect(() =>
        persist({
            _id: 'synthetic',
            playlist: { header: channels.header },
        } as unknown as Playlist)
    ).toThrow('no channel list');
    expect(f.upsert).not.toHaveBeenCalled();
});

describe('the capability', () => {
    const host = window as unknown as { electron?: Record<string, unknown> };
    const original = host.electron;
    afterEach(() => {
        host.electron = original;
        TestBed.resetTestingModule();
    });

    it('requires SQLite, an explicit enabled flag, and both methods', () => {
        const service = TestBed.inject(RuntimeCapabilitiesService);
        host.electron = {
            dbGetM3uDocumentMeta: jest.fn(),
            dbSaveM3uDocumentMeta: jest.fn(),
            compactM3uMetadataEnabled: true,
        };
        expect(service.supportsM3uDocumentMeta).toBe(false);
        for (const name of [
            'dbDeleteAllPlaylists',
            'dbDeletePlaylist',
            'dbGetAppPlaylist',
            'dbGetAppPlaylists',
            'dbGetAppState',
            'dbSetAppState',
            'dbUpsertAppPlaylist',
            'dbUpsertAppPlaylists',
        ])
            host.electron[name] = jest.fn();
        expect(service.supportsM3uDocumentMeta).toBe(true);
        host.electron['compactM3uMetadataEnabled'] = false;
        expect(service.supportsM3uDocumentMeta).toBe(false);
        host.electron['compactM3uMetadataEnabled'] = true;
        delete host.electron['dbSaveM3uDocumentMeta'];
        expect(service.supportsM3uDocumentMeta).toBe(false);
    });

    it('is offered only by the native standalone authority', () => {
        const bridge = { dbGetM3uDocumentMeta: jest.fn() };
        host.electron = bridge;
        const backend = TestBed.configureTestingModule({
            providers: [
                {
                    provide: RuntimeCapabilitiesService,
                    useValue: {
                        supportsSqlite: true,
                        supportsM3uDocumentMeta: true,
                    },
                },
            ],
        }).inject(PlaylistStorageBackend);

        expect(backend.compactM3uDocumentStore()).toBe(bridge);
        backend.installServerStore({} as never);
        expect(backend.compactM3uDocumentStore()).toBeNull();
    });
});
