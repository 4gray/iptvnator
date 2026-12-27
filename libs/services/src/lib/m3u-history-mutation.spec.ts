import { TestBed } from '@angular/core/testing';
import { firstValueFrom, of } from 'rxjs';
import {
    touchM3uRecentlyViewed,
    type M3uRecentlyViewedItem,
    type Playlist,
} from '@iptvnator/shared/interfaces';
import { PlaylistsService } from './playlists.service';
import { setActivePersonalScope } from './profiles/active-scope';
import { RuntimeCapabilitiesService } from './runtime-capabilities.service';

const url = 'https://streams.example.test/a';
const item = (itemUrl = url): M3uRecentlyViewedItem => ({
    source: 'm3u',
    id: itemUrl,
    url: itemUrl,
    title: 'Synthetic Channel',
    category_id: 'live',
    added_at: '2026-06-20T08:00:00.000Z',
});
const stored = item('https://streams.example.test/b');

function fixture(compact = true) {
    const row = {
        _id: 'synthetic',
        recentlyViewed: [stored, { ...item(), group_title: 'Kept' }],
        playlist: { items: [{ url }] },
    } as Playlist;
    const native = jest.fn(async () => ({
        _id: row._id,
        recentlyViewed: [item(), stored],
    }));
    const bridge = {
        active: () => false,
        mutate: jest.fn(async () => null as Playlist | null),
        project: jest.fn(),
    };
    const get = jest.fn(() => of(row));
    const persist = jest.fn(async (value: Playlist) => value);
    const migrated = jest.fn(async () => undefined);
    const service = Object.assign(Object.create(PlaylistsService.prototype), {
        playlistWriteQueues: new Map(),
        deletingAll: Promise.resolve(),
        resets: 0,
        historySync: bridge,
        getPlaylistById: get,
        persistPlaylistMutation: persist,
        ensureElectronPlaylistMigrations: migrated,
        storageBackend: {
            kind: () => 'electron',
            compactM3uDocumentStore: () => null,
            compactM3uHistoryStore: () =>
                compact ? { dbTouchM3uHistory: native } : null,
        },
    }) as PlaylistsService;
    return { service, native, bridge, get, persist, migrated, row };
}

afterEach(() => {
    setActivePersonalScope('shared');
    jest.useRealTimers();
});

it('sends only the item and returns history without a full playlist read', async () => {
    const f = fixture();
    expect(
        await firstValueFrom(
            f.service.addM3uRecentlyViewed('synthetic', item())
        )
    ).toEqual({ _id: 'synthetic', recentlyViewed: [item(), stored] });
    expect(f.native).toHaveBeenCalledWith('synthetic', item());
    expect(f.get).not.toHaveBeenCalled();
    expect(f.persist).not.toHaveBeenCalled();
    expect(() => f.service.addM3uRecentlyViewed('', item())).toThrow(
        'Playlist ID is required'
    );
});

it('keeps the full path for old or disabled bridges, and both paths agree', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-06-21T12:00:00.000Z'));
    const f = fixture(false);
    const result = await firstValueFrom(
        f.service.addM3uRecentlyViewed('synthetic', item())
    );
    expect(f.native).not.toHaveBeenCalled();
    // The compact write applies this same function in the worker.
    expect(result.recentlyViewed).toEqual(
        touchM3uRecentlyViewed(
            f.row.recentlyViewed as M3uRecentlyViewedItem[],
            item(),
            '2026-06-21T12:00:00.000Z'
        )
    );
    expect(f.persist).toHaveBeenCalledTimes(1);
});

it('keeps an active sync projection as the authority', async () => {
    const f = fixture();
    f.bridge.active = () => true;
    f.bridge.mutate.mockResolvedValue({ ...f.row, recentlyViewed: [] });
    expect(
        (
            await firstValueFrom(
                f.service.addM3uRecentlyViewed('synthetic', item())
            )
        ).recentlyViewed
    ).toEqual([]);
    expect(f.native).not.toHaveBeenCalled();
    expect(f.persist).not.toHaveBeenCalled();
});

it('never writes the household history for a personal profile', async () => {
    const f = fixture();
    setActivePersonalScope('profile:synthetic');
    await expect(
        firstValueFrom(f.service.addM3uRecentlyViewed('synthetic', item()))
    ).rejects.toThrow();
    expect(f.native).not.toHaveBeenCalled();
    expect(f.persist).not.toHaveBeenCalled();
});

it('rejects when the profile changes while migrations run', async () => {
    const f = fixture();
    f.migrated.mockImplementation(async () => {
        setActivePersonalScope('profile:synthetic');
    });
    await expect(
        firstValueFrom(f.service.addM3uRecentlyViewed('synthetic', item()))
    ).rejects.toThrow('profile has changed');
    expect(f.native).not.toHaveBeenCalled();
});

it('uses the full path when the compact store goes away while the write waits', async () => {
    const f = fixture();
    const backend = (
        f.service as unknown as {
            storageBackend: { compactM3uHistoryStore: () => unknown };
        }
    ).storageBackend;
    const store = backend.compactM3uHistoryStore();
    // Present when the write is queued, gone (server authority) when it runs.
    backend.compactM3uHistoryStore = jest
        .fn()
        .mockReturnValueOnce(store)
        .mockReturnValue(null);

    const result = await firstValueFrom(
        f.service.addM3uRecentlyViewed('synthetic', item())
    );

    expect(f.native).not.toHaveBeenCalled();
    expect(f.persist).toHaveBeenCalledTimes(1);
    expect(result.recentlyViewed?.[0]).toMatchObject({ url });
});

it('surfaces a compact write error and releases the queue', async () => {
    const f = fixture();
    f.native.mockRejectedValueOnce(new Error('synthetic write failed'));
    await expect(
        firstValueFrom(f.service.addM3uRecentlyViewed('synthetic', item()))
    ).rejects.toThrow('synthetic write failed');
    expect(f.persist).not.toHaveBeenCalled();
    await firstValueFrom(f.service.addM3uRecentlyViewed('synthetic', item()));
    expect(f.native).toHaveBeenCalledTimes(2);
});

describe('supportsM3uHistoryMutations', () => {
    const host = window as unknown as { electron?: Record<string, unknown> };
    const original = host.electron;
    afterEach(() => {
        host.electron = original;
    });

    it('requires SQLite, an explicit enabled flag, and the compact method', () => {
        const service = TestBed.inject(RuntimeCapabilitiesService);
        host.electron = {
            dbTouchM3uHistory: jest.fn(),
            compactM3uHistoryEnabled: true,
        };
        expect(service.supportsM3uHistoryMutations).toBe(false);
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
        expect(service.supportsM3uHistoryMutations).toBe(true);
        host.electron['compactM3uHistoryEnabled'] = false;
        expect(service.supportsM3uHistoryMutations).toBe(false);
        host.electron['compactM3uHistoryEnabled'] = true;
        delete host.electron['dbTouchM3uHistory'];
        expect(service.supportsM3uHistoryMutations).toBe(false);
    });
});
