import { Injector, runInInjectionContext } from '@angular/core';
import type { CategorySelectionSnapshot } from '@iptvnator/shared/interfaces/category-selection';
import { DatabaseService } from './database-electron.service';
import { PlaylistStorageBackend } from './playlist-storage-backend';
import { CategorySelectionService } from './category-selection/category-selection.service';
import { sourceConnection } from './source-sync/source-connection';

jest.mock('./source-sync/source-connection', () => ({
    ...jest.requireActual('./source-sync/source-connection'),
    sourceConnection: jest.fn(),
}));

const sourceId = 'xtream-a';
const snapshot: CategorySelectionSnapshot = {
    version: 1,
    address: {
        instanceId: 'nas',
        sourceId,
        sourceIncarnation: 'inc',
        provider: 'xtream',
        section: 'movie',
        scope: 'shared',
    },
    baseline: {
        revision: 1,
        defaultEnabled: false,
        choices: [{ categoryId: '7', enabled: true }],
    },
    overrides: null,
    etag: '"current"',
};

/** An old numeric cache cannot tell whether row 7 is provider key '7' or '007'. */
describe('cached Xtream synchronized selection identity fence', () => {
    const originalElectron = window.electron;
    const calls = {
        dbGetCategories: jest.fn(),
        dbGetContent: jest.fn(),
        dbSearchContent: jest.fn(),
        dbGlobalSearch: jest.fn(),
    };
    const client = { read: jest.fn(), supports: jest.fn() };
    let service: DatabaseService;
    beforeEach(() => {
        jest.clearAllMocks();
        (sourceConnection as jest.Mock).mockReturnValue({
            instanceId: 'nas',
            apiUrl: 'https://example.test',
        });
        client.supports.mockReturnValue(true);
        client.read.mockResolvedValue(snapshot);
        Object.values(calls).forEach((call) => call.mockResolvedValue([]));
        Object.defineProperty(window, 'electron', {
            configurable: true,
            writable: true,
            value: calls,
        });
        const injector = Injector.create({
            providers: [
                {
                    provide: PlaylistStorageBackend,
                    useValue: {
                        documentStore: () => ({
                            dbGetAppPlaylistMetas: async () => [
                                {
                                    _id: sourceId,
                                    serverUrl: 'https://provider.test',
                                    username: 'fixture',
                                    password: 'fixture',
                                },
                            ],
                        }),
                    },
                },
                { provide: CategorySelectionService, useValue: client },
            ],
        });
        service = runInInjectionContext(injector, () => new DatabaseService());
    });
    afterEach(() =>
        Object.defineProperty(window, 'electron', {
            configurable: true,
            writable: true,
            value: originalElectron,
        })
    );
    it('refuses initialized numeric-cache browse and search rather than trusting coincident numeric IDs', async () => {
        const message = 'verified raw provider ID cache';
        await expect(
            service.getXtreamCategories(sourceId, 'movies')
        ).rejects.toThrow(message);
        await expect(
            service.getXtreamContent(sourceId, 'movie')
        ).rejects.toThrow(message);
        await expect(
            service.searchXtreamContent(sourceId, 'test', ['movie'])
        ).rejects.toThrow(message);
        await expect(
            service.globalSearchContent('test', ['movie'])
        ).rejects.toThrow(message);
        Object.values(calls).forEach((call) =>
            expect(call).not.toHaveBeenCalled()
        );
    });
    it('keeps unconfigured legacy local reads intact', async () => {
        client.read.mockResolvedValue({
            ...snapshot,
            baseline: { revision: 0, defaultEnabled: true, choices: [] },
        });
        await service.getXtreamCategories(sourceId, 'movies');
        await service.getXtreamContent(sourceId, 'movie');
        expect(calls.dbGetCategories).toHaveBeenCalledWith(sourceId, 'movies');
        expect(calls.dbGetContent).toHaveBeenCalledWith(sourceId, 'movie');
    });
});
