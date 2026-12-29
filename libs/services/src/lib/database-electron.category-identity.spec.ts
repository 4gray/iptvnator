import { Injector, runInInjectionContext } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { CategorySelectionSnapshot } from '@iptvnator/shared/interfaces/category-selection';
import { DatabaseService } from './database-electron.service';
import { PlaylistStorageBackend } from './playlist-storage-backend';
import { CategorySelectionService } from './category-selection/category-selection.service';
import {
    PersonalScopeChangedError,
    setActivePersonalScope,
} from './profiles/active-scope';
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
        dbGetContentHead: jest.fn(),
        dbSearchContent: jest.fn(),
        dbGlobalSearch: jest.fn(),
        dbGetGlobalRecentlyAdded: jest.fn(),
        dbRecoverXtreamCategoryIds: jest.fn(),
    };
    const client = {
        read: jest.fn(),
        mayRequireSelection: jest.fn(),
        supports: jest.fn(),
        catalogHeadStamp: jest.fn(),
        peek: jest.fn(),
    };
    const listMetas = jest.fn();
    let service: DatabaseService;
    beforeEach(() => {
        jest.clearAllMocks();
        (sourceConnection as jest.Mock).mockReturnValue({
            instanceId: 'nas',
            apiUrl: 'https://example.test',
        });
        client.mayRequireSelection.mockReturnValue(true);
        client.supports.mockReturnValue(true);
        client.catalogHeadStamp.mockReturnValue('verified-revision');
        client.peek.mockReturnValue(snapshot);
        client.read.mockResolvedValue(snapshot);
        listMetas.mockResolvedValue([
            {
                _id: sourceId,
                serverUrl: 'https://provider.test',
                username: 'fixture',
                password: 'fixture',
            },
        ]);
        Object.values(calls).forEach((call) => call.mockResolvedValue([]));
        Object.defineProperty(window, 'electron', {
            configurable: true,
            writable: true,
            value: calls,
        });
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: PlaylistStorageBackend,
                    useValue: {
                        documentStore: () => ({
                            dbGetAppPlaylistMetas: listMetas,
                        }),
                    },
                },
                { provide: CategorySelectionService, useValue: client },
            ],
        });
        service = runInInjectionContext(
            TestBed.inject(Injector),
            () => new DatabaseService()
        );
    });
    afterEach(() =>
        Object.defineProperty(window, 'electron', {
            configurable: true,
            writable: true,
            value: originalElectron,
        })
    );
    it('uses the owner-scoped metadata operation for recovery', async () => {
        const rows = [
            {
                category_id: '007',
                category_name: 'Synthetic group',
                parent_id: 0,
            },
        ];
        await service.recoverXtreamCategoryIds(sourceId, rows, 'live', 'nas');
        expect(calls.dbRecoverXtreamCategoryIds).toHaveBeenCalledWith(
            sourceId,
            rows,
            'live',
            'nas'
        );
    });
    it('sends exact choices to category, content and search reads without trusting the unfiltered first batch', async () => {
        const selected = {
            ...snapshot,
            baseline: {
                ...snapshot.baseline,
                choices: [{ categoryId: '007', enabled: true }],
            },
        };
        client.read.mockResolvedValue(selected);
        client.peek.mockReturnValue(selected);
        const policy = {
            categorySelections: [selected],
            categorySelectionLegacySources: [],
        };
        await service.getXtreamCategories(sourceId, 'movies');
        expect(calls.dbGetCategories).toHaveBeenCalledWith(
            sourceId,
            'movies',
            selected
        );
        await service.getXtreamContent(sourceId, 'movie');
        expect(calls.dbGetContent).toHaveBeenCalledWith(
            sourceId,
            'movie',
            selected
        );
        await expect(
            service.getXtreamContentHead(sourceId, 'movie', 8)
        ).resolves.toEqual([]);
        expect(calls.dbGetContentHead).toHaveBeenCalledWith(
            sourceId,
            'movie',
            8,
            selected
        );
        await service.searchXtreamContent(sourceId, 'test', ['movie'], false);
        expect(calls.dbSearchContent).toHaveBeenCalledWith(
            sourceId,
            'test',
            ['movie'],
            true,
            policy
        );
        await service.globalSearchContent(
            'test',
            ['movie'],
            false,
            ['xtream'],
            { limit: 15, offset: 2 }
        );
        expect(calls.dbGlobalSearch).toHaveBeenCalledWith(
            'test',
            ['movie'],
            true,
            ['xtream'],
            { ...policy, limit: 15, offset: 2 }
        );
    });
    it('limits Recently Added to the requested sections and keeps uninitialized sections local', async () => {
        client.read.mockImplementation(async ({ section }) =>
            section === 'movie' ? snapshot : undefined
        );
        await service.getGlobalRecentlyAdded('all', 20, 'xtream');
        expect(calls.dbGetGlobalRecentlyAdded).toHaveBeenCalledWith(
            'all',
            20,
            'xtream',
            {
                categorySelections: [snapshot],
                categorySelectionLegacySources: [
                    { sourceId, provider: 'xtream', section: 'series' },
                ],
            }
        );
        client.read.mockClear();
        await service.getGlobalRecentlyAdded('vod', 10);
        expect(client.read).toHaveBeenCalledTimes(1);
        expect(calls.dbGetGlobalRecentlyAdded).toHaveBeenCalledWith(
            'vod',
            10,
            undefined,
            {
                categorySelections: [snapshot],
                categorySelectionLegacySources: [],
            }
        );
        await service.getGlobalRecentlyAdded('series', 10, 'stalker');
        expect(client.read).toHaveBeenCalledTimes(1);
        expect(calls.dbGetGlobalRecentlyAdded).toHaveBeenLastCalledWith(
            'series',
            10,
            'stalker'
        );
    });
    it('does not fetch an unrestricted first batch while a linked selection lacks its verified stamp', async () => {
        client.catalogHeadStamp.mockReturnValue(null);
        calls.dbGetContentHead.mockResolvedValueOnce([{ id: 1 }]);
        await expect(
            service.getXtreamContentHead(sourceId, 'movie', 1)
        ).resolves.toEqual([]);
        expect(calls.dbGetContentHead).not.toHaveBeenCalled();
    });
    it('rejects a missing source inventory before issuing a global query', async () => {
        listMetas.mockResolvedValueOnce(undefined);
        await expect(
            service.globalSearchContent('query', ['live'])
        ).rejects.toThrow();
        expect(calls.dbGlobalSearch).not.toHaveBeenCalled();
    });
    it('keeps legacy sources separate and skips unrelated providers in global search', async () => {
        const [linked] = await listMetas();
        listMetas.mockResolvedValueOnce([
            linked,
            {
                _id: 'stalker-a',
                portalUrl: 'https://portal.example.test',
                macAddress: 'synthetic',
            },
            { _id: 'm3u-a' },
            { ...linked, _id: 'local' },
        ]);
        client.read.mockImplementation(async ({ sourceId: id }) =>
            id === sourceId ? snapshot : undefined
        );
        await service.globalSearchContent('query', ['movie'], false, [
            'xtream',
        ]);
        expect(client.read).toHaveBeenCalledTimes(2);
        expect(calls.dbGlobalSearch).toHaveBeenCalledWith(
            'query',
            ['movie'],
            true,
            ['xtream'],
            {
                categorySelections: [snapshot],
                categorySelectionLegacySources: [
                    { provider: 'xtream', sourceId: 'local', section: 'movie' },
                ],
            }
        );
    });
    it('keeps standalone IPC arguments without category policy', async () => {
        (sourceConnection as jest.Mock).mockReturnValue(undefined);
        await service.getXtreamCategories(sourceId, 'live');
        await service.getXtreamContentHead(sourceId, 'series', 10);
        await service.searchXtreamContent(sourceId, 'query', ['series'], false);
        await service.globalSearchContent(
            'query',
            ['series'],
            false,
            undefined,
            { limit: 1 }
        );
        await service.getGlobalRecentlyAdded('all', 20, 'xtream');
        expect(calls.dbGetGlobalRecentlyAdded).toHaveBeenCalledWith(
            'all',
            20,
            'xtream'
        );
        expect(client.read).not.toHaveBeenCalled();
        expect(listMetas).not.toHaveBeenCalled();
        expect(calls.dbGetCategories).toHaveBeenCalledWith(sourceId, 'live');
        expect(calls.dbGetContentHead).toHaveBeenCalledWith(
            sourceId,
            'series',
            10
        );
        expect(calls.dbSearchContent).toHaveBeenCalledWith(
            sourceId,
            'query',
            ['series'],
            false
        );
        expect(calls.dbGlobalSearch).toHaveBeenCalledWith(
            'query',
            ['series'],
            false,
            undefined,
            { limit: 1 }
        );
    });
    it('passes exact initialized selection to native database for raw-ID filtering', async () => {
        await service.getXtreamCategories(sourceId, 'movies');
        await service.getXtreamContent(sourceId, 'movie');
        await service.searchXtreamContent(sourceId, 'test', ['movie']);
        await service.globalSearchContent('test', ['movie']);
        expect(calls.dbGetCategories).toHaveBeenCalledWith(
            sourceId,
            'movies',
            snapshot
        );
        expect(calls.dbGetContent).toHaveBeenCalledWith(
            sourceId,
            'movie',
            snapshot
        );
        expect(calls.dbSearchContent).toHaveBeenCalledWith(
            sourceId,
            'test',
            ['movie'],
            true,
            {
                categorySelections: [snapshot],
                categorySelectionLegacySources: [],
            }
        );
        expect(calls.dbGlobalSearch).toHaveBeenCalledWith(
            'test',
            ['movie'],
            true,
            undefined,
            {
                categorySelections: [snapshot],
                categorySelectionLegacySources: [],
            }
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
    it('keeps linked sources with no initialized choices on the legacy read paths', async () => {
        client.read.mockResolvedValue(undefined);
        client.mayRequireSelection.mockReturnValue(false);
        client.supports.mockReturnValue(false);
        await service.getXtreamCategories(sourceId, 'live');
        await service.getXtreamContentHead(sourceId, 'movie', 2);
        await service.searchXtreamContent(sourceId, 'sample', ['movie'], false);
        await service.globalSearchContent('sample', ['movie'], false);
        expect(calls.dbGetCategories).toHaveBeenCalledWith(sourceId, 'live');
        expect(calls.dbGetContentHead).toHaveBeenCalledWith(
            sourceId,
            'movie',
            2
        );
        expect(calls.dbSearchContent).toHaveBeenCalledWith(
            sourceId,
            'sample',
            ['movie'],
            false
        );
        expect(calls.dbGlobalSearch).toHaveBeenCalledWith(
            'sample',
            ['movie'],
            false,
            undefined,
            undefined
        );
    });

    it('discards a late response from a replaced source connection', async () => {
        calls.dbGetContent.mockImplementationOnce(async () => {
            (sourceConnection as jest.Mock).mockReturnValue(null);
            return [{ id: 1 }];
        });
        await expect(
            service.getXtreamContent(sourceId, 'movie')
        ).rejects.toThrow('owner changed');
    });

    it('does not send a previous profile’s choices if the active profile changes during lookup', async () => {
        client.read.mockImplementationOnce(async () => {
            setActivePersonalScope(
                'profile:aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
            );
            return snapshot;
        });
        try {
            await expect(
                service.getXtreamCategories(sourceId, 'movies')
            ).rejects.toBeInstanceOf(PersonalScopeChangedError);
            expect(calls.dbGetCategories).not.toHaveBeenCalled();
        } finally {
            setActivePersonalScope('shared');
        }
    });

    it('passes exact initialized M3U keys to the corrected global-search index', async () => {
        const m3u = {
            ...snapshot,
            address: {
                ...snapshot.address,
                sourceId: 'm3u-a',
                provider: 'm3u' as const,
                section: 'live' as const,
            },
            baseline: {
                revision: 1,
                defaultEnabled: false,
                choices: [
                    { categoryId: '', enabled: true },
                    { categoryId: ' ', enabled: false },
                    { categoryId: 'FR ', enabled: true },
                ],
            },
        };
        listMetas.mockResolvedValue([{ _id: 'm3u-a' }]);
        client.read.mockResolvedValue(m3u);
        await service.globalSearchContent('test', ['live'], false, ['m3u']);
        expect(calls.dbGlobalSearch).toHaveBeenCalledWith(
            'test',
            ['live'],
            true,
            ['m3u'],
            {
                categorySelections: [m3u],
                categorySelectionLegacySources: [],
            }
        );
    });
});
