import { TestBed } from '@angular/core/testing';
import { RuntimeCapabilitiesService } from './runtime-capabilities.service';
const host = window as unknown as { electron?: Record<string, unknown> };
const original = host.electron;
afterEach(() => {
    host.electron = original;
});
it('requires SQLite, an explicit enabled flag, and the compact method', () => {
    const service = TestBed.inject(RuntimeCapabilitiesService);
    host.electron = {
        dbMutateM3uFavorites: jest.fn(),
        compactM3uFavoritesEnabled: true,
    };
    expect(service.supportsM3uFavoriteMutations).toBe(false);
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
    expect(service.supportsM3uFavoriteMutations).toBe(true);
    host.electron['compactM3uFavoritesEnabled'] = false;
    expect(service.supportsM3uFavoriteMutations).toBe(false);
    host.electron['compactM3uFavoritesEnabled'] = true;
    delete host.electron['dbMutateM3uFavorites'];
    expect(service.supportsM3uFavoriteMutations).toBe(false);
});
