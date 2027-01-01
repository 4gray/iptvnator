import { Injector, runInInjectionContext } from '@angular/core';
import { DatabaseService } from './database-electron.service';
import { PlaylistStorageBackend } from './playlist-storage-backend';

describe('DatabaseService.updateXtreamPlaylistDetails', () => {
    const originalElectron = window.electron;
    let dbUpdatePlaylist: jest.Mock;
    let service: DatabaseService;

    beforeEach(() => {
        dbUpdatePlaylist = jest.fn().mockResolvedValue({ success: true });
        Object.defineProperty(window, 'electron', {
            configurable: true,
            writable: true,
            value: { dbUpdatePlaylist },
        });
        const injector = Injector.create({
            providers: [
                {
                    provide: PlaylistStorageBackend,
                    useValue: { kind: () => 'electron' },
                },
            ],
        });
        service = runInInjectionContext(injector, () => new DatabaseService());
    });

    afterEach(() => {
        Object.defineProperty(window, 'electron', {
            configurable: true,
            writable: true,
            value: originalElectron,
        });
    });

    it('stores the update date in the same write as the refresh time', async () => {
        const updateDate = Date.UTC(2026, 0, 2, 3, 4, 5);

        await expect(
            service.updateXtreamPlaylistDetails({
                id: 'synthetic-playlist',
                updateDate,
            })
        ).resolves.toBe(true);

        // A source opened right after a refresh compares this date with the
        // one in memory; a later separate write made it reload the catalog.
        expect(dbUpdatePlaylist).toHaveBeenCalledTimes(1);
        expect(dbUpdatePlaylist).toHaveBeenCalledWith('synthetic-playlist', {
            updateDate,
            lastUpdated: '2026-01-02T03:04:05.000Z',
        });
    });

    it('leaves both dates alone when none is given', async () => {
        await service.updateXtreamPlaylistDetails({
            id: 'synthetic-playlist',
            title: 'Synthetic source',
        });

        const updates = dbUpdatePlaylist.mock.calls[0][1];
        expect(updates).not.toHaveProperty('updateDate');
        expect(updates).not.toHaveProperty('lastUpdated');
    });
});
