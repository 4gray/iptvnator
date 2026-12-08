import { firstValueFrom, of } from 'rxjs';
import { Playlist } from '@iptvnator/shared/interfaces';
import { PlaylistsService } from './playlists.service';

// Performance journey J1: the playlist effect and the XMLTV source
// reconciliation both read the inventory at startup. They must share one
// worker round trip, without ever handing a caller a pre-write inventory.
describe('PlaylistsService inventory reads', () => {
    const original = window.electron;
    afterEach(() => {
        window.electron = original;
        jest.restoreAllMocks();
    });

    function deferred<T>() {
        let resolve!: (value: T) => void;
        const promise = new Promise<T>((done) => (resolve = done));
        return { promise, resolve };
    }

    async function until(ready: () => boolean, what: string) {
        for (let turn = 0; !ready(); turn += 1) {
            if (turn > 100) throw new Error(`${what} never started`);
            await Promise.resolve();
        }
    }

    function setup() {
        const reads: ReturnType<typeof deferred<Playlist[]>>[] = [];
        const electron = {
            dbGetAppState: jest.fn(
                async (_key: string): Promise<string | null> => '1'
            ),
            dbSetAppState: jest.fn(),
            dbRecoverLegacyPlaylists: jest.fn(async () => undefined),
            dbGetAppPlaylists: jest.fn(async () => []),
            dbGetAppPlaylistMetas: jest.fn(() => {
                const read = deferred<Playlist[]>();
                reads.push(read);
                return read.promise;
            }),
            dbGetAppPlaylistFavoriteChannels: jest.fn(async () => []),
            dbUpsertAppPlaylist: jest.fn(async () => undefined),
        };
        window.electron = electron as unknown as typeof window.electron;
        const service = Object.create(
            PlaylistsService.prototype
        ) as PlaylistsService;
        Object.assign(service, {
            historySync: {
                active: () => false,
                project: async <T>(row: T) => row,
                mutate: async () => null,
            },
            favoriteSync: {
                active: () => false,
                project: async <T>(row: T) => row,
                mutate: async () => null,
            },
            dbService: { getAll: jest.fn(() => of([])) },
            storageBackend: {
                kind: () => 'electron',
                documentStore: () => window.electron,
            },
            electronMigrationPromise: null,
            playlistWriteQueues: new Map(),
            deletingAll: Promise.resolve(),
            resets: 0,
        });
        const settle = async (index: number, playlists: Playlist[]) => {
            // The read starts after the memoized migration's awaits.
            await until(() => !!reads[index], `metadata read ${index}`);
            reads[index].resolve(playlists);
        };
        return { electron, service, settle };
    }

    const source = (id: string) =>
        ({ _id: id, title: id, favorites: ['a'] }) as unknown as Playlist;

    it('shares one metadata read between concurrent callers', async () => {
        const { electron, service, settle } = setup();

        const effectRead = firstValueFrom(service.getAllPlaylists());
        const reconcileRead = firstValueFrom(service.getAllPlaylists());
        await settle(0, [source('m3u')]);
        const [first, second] = await Promise.all([effectRead, reconcileRead]);

        expect(electron.dbGetAppPlaylistMetas).toHaveBeenCalledTimes(1);
        expect(second).toEqual(first);
        // The joiner holds its own copy: no caller mutates another's result.
        expect(second).not.toBe(first);
        expect(second[0].favorites).not.toBe(first[0].favorites);
    });

    it('never reuses a settled read', async () => {
        const { electron, service, settle } = setup();

        const first = firstValueFrom(service.getAllPlaylists());
        await settle(0, [source('before')]);
        await first;
        const second = firstValueFrom(service.getAllPlaylists());
        await settle(1, [source('after')]);

        await expect(second).resolves.toEqual([source('after')]);
        expect(electron.dbGetAppPlaylistMetas).toHaveBeenCalledTimes(2);
    });

    it('stops sharing once the startup read settled', async () => {
        const { electron, service, settle } = setup();

        const startup = firstValueFrom(service.getAllPlaylists());
        await settle(0, [source('startup')]);
        await startup;
        // Writes that bypass this service (e.g. the settings reset through
        // DatabaseService) are possible from here on, so every caller reads.
        const first = firstValueFrom(service.getAllPlaylists());
        const second = firstValueFrom(service.getAllPlaylists());
        await settle(1, [source('one')]);
        await settle(2, [source('two')]);

        await expect(first).resolves.toEqual([source('one')]);
        await expect(second).resolves.toEqual([source('two')]);
        expect(electron.dbGetAppPlaylistMetas).toHaveBeenCalledTimes(3);
    });

    it('starts a fresh read for callers that arrive after a write', async () => {
        const { electron, service, settle } = setup();
        const added = source('added');

        const staleRead = firstValueFrom(service.getAllPlaylists());
        await until(
            () => electron.dbGetAppPlaylistMetas.mock.calls.length > 0,
            'metadata read 0'
        );
        await firstValueFrom(service.addPlaylist(added));
        const freshRead = firstValueFrom(service.getAllPlaylists());
        await settle(0, []);
        await settle(1, [added]);

        await expect(staleRead).resolves.toEqual([]);
        await expect(freshRead).resolves.toEqual([added]);
        expect(electron.dbGetAppPlaylistMetas).toHaveBeenCalledTimes(2);
    });

    it('uses metadata reads for getPlaylistsForAutoUpdate without loading full payloads', async () => {
        const { electron, service, settle } = setup();
        const autoRefreshM3u = {
            ...source('auto-m3u'),
            autoRefresh: true,
        } as Playlist;
        const manualM3u = {
            ...source('manual-m3u'),
            autoRefresh: false,
        } as Playlist;

        const pending = firstValueFrom(service.getPlaylistsForAutoUpdate());
        await settle(0, [autoRefreshM3u, manualM3u]);

        await expect(pending).resolves.toEqual([
            expect.objectContaining({
                _id: 'auto-m3u',
                autoRefresh: true,
            }),
        ]);
        expect(electron.dbGetAppPlaylistMetas).toHaveBeenCalledTimes(1);
        expect(electron.dbGetAppPlaylists).not.toHaveBeenCalled();
    });

    it('migrates Stalker flags using metadata reads and fetches only candidates', async () => {
        const { electron, service } = setup();
        const legacyStalker = {
            _id: 'stalker-legacy',
            title: 'Legacy Stalker',
            macAddress: '00:1A:79:AA:BB:CC',
            portalUrl: 'http://example.com/stalker_portal/c/',
        } as Playlist;
        const m3u = source('m3u-large');
        const dbGetAppPlaylist = jest.fn(async (id: string) =>
            id === 'stalker-legacy' ? legacyStalker : null
        );
        const dbUpsertAppPlaylists = jest.fn(async () => undefined);
        Object.assign(electron, {
            dbGetAppState: jest.fn(async (key: string) =>
                key.includes('stalker') ? null : '1'
            ),
            dbGetAppPlaylistMetas: jest.fn(async () => [m3u, legacyStalker]),
            dbGetAppPlaylist,
            dbUpsertAppPlaylists,
        });

        await firstValueFrom(service.getAllPlaylists());

        expect(electron.dbGetAppPlaylists).not.toHaveBeenCalled();
        expect(dbGetAppPlaylist).toHaveBeenCalledTimes(1);
        expect(dbGetAppPlaylist).toHaveBeenCalledWith('stalker-legacy');
        expect(dbUpsertAppPlaylists).toHaveBeenCalledWith([
            expect.objectContaining({
                _id: 'stalker-legacy',
                isFullStalkerPortal: true,
            }),
        ]);
    });
});
