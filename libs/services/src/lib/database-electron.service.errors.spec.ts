import { Injector, runInInjectionContext } from '@angular/core';
import { DatabaseService } from './database-electron.service';
import { PlaylistStorageBackend } from './playlist-storage-backend';

type AnyMethod = (...args: unknown[]) => Promise<unknown>;

/** Every bridge call fails, so each method takes its logged error path. */
function failingBridge(): Record<string, jest.Mock> {
    const calls: Record<string, jest.Mock> = {};
    return new Proxy(calls, {
        get(target, property: string) {
            if (property === 'onDbOperationEvent') {
                return undefined;
            }
            target[property] ??= jest
                .fn()
                .mockRejectedValue(new Error(`synthetic ${property} failure`));
            return target[property];
        },
    });
}

const CASES: ReadonlyArray<readonly [string, unknown[]]> = [
    ['cancelOperation', ['synthetic-op']],
    ['deletePlaylist', ['synthetic-playlist']],
    ['deleteAllPlaylists', []],
    ['updateXtreamPlaylist', [{ _id: 'synthetic-playlist' }]],
    ['updateXtreamPlaylistDetails', [{ id: 'synthetic-playlist' }]],
    ['setXtreamPlaylistServerTimezone', ['synthetic-playlist', 'UTC']],
    ['setCategoryLocks', ['synthetic-playlist', 'live', [1]]],
    ['updateCategoryVisibility', [[1], true]],
    ['saveXtreamContent', ['synthetic-playlist', [], 'live']],
    ['clearXtreamImportCache', ['synthetic-playlist']],
    ['readAppState', ['synthetic-key']],
    ['setAppState', ['synthetic-key', 'value']],
    ['getGlobalRecentlyAdded', ['all', 10]],
    ['getGlobalRecentlyViewed', []],
    ['getGlobalFavorites', []],
    ['getAllGlobalFavorites', []],
    ['clearGlobalRecentlyViewed', []],
    ['addToFavorites', [{ content_id: 1, playlist_id: 'synthetic-playlist' }]],
    ['removeFromFavorites', [1, 'synthetic-playlist']],
    ['isFavorite', [1, 'synthetic-playlist']],
    ['getFavorites', ['synthetic-playlist']],
    ['getRecentItems', ['synthetic-playlist']],
    ['addRecentItem', [1, 'synthetic-playlist']],
    ['deferLiveHistory', ['synthetic-playlist', { xtreamId: 1 }]],
    ['setContentMetadataIfMissing', [1, { originalTitle: 'Synthetic' }]],
    ['clearPlaylistRecentItems', ['synthetic-playlist']],
    ['removeRecentItem', [1, 'synthetic-playlist']],
    [
        'removeRecentItemsBatch',
        [[{ id: 1, playlist_id: 'synthetic-playlist' }]],
    ],
    ['getContentByXtreamId', [1, 'synthetic-playlist', 'movie']],
];

describe('DatabaseService bridge failures', () => {
    const originalElectron = window.electron;
    let service: DatabaseService;
    let errorSpy: jest.SpyInstance;

    beforeEach(() => {
        Object.defineProperty(window, 'electron', {
            configurable: true,
            writable: true,
            value: failingBridge(),
        });
        errorSpy = jest
            .spyOn(console, 'error')
            .mockImplementation(() => undefined);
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
        jest.restoreAllMocks();
        Object.defineProperty(window, 'electron', {
            configurable: true,
            writable: true,
            value: originalElectron,
        });
    });

    it.each(CASES)(
        '%s logs the failure under the Database scope',
        async (name, args) => {
            const method = (service as unknown as Record<string, AnyMethod>)[
                name
            ];
            expect(typeof method).toBe('function');

            await method.apply(service, args).catch(() => undefined);

            expect(errorSpy).toHaveBeenCalled();
            expect(errorSpy.mock.calls[0][0]).toBe('[Database]');
        }
    );
});
