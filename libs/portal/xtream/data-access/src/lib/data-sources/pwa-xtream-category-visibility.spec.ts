import { TestBed } from '@angular/core/testing';
import { PwaXtreamDataSource } from './pwa-xtream-data-source';
import {
    XtreamApiService,
    XtreamCredentials,
} from '../services/xtream-api.service';
import {
    activePersonalScope,
    PersonalScopeChangedError,
    setActivePersonalScope,
} from '@iptvnator/services/profiles/active-scope';
import { ParentalLockService } from '@iptvnator/services';
import { CategorySelectionService } from '@iptvnator/services/category-selection';
import { sourceConnection } from '@iptvnator/services/source-sync/connection';
import type { CategorySelectionSnapshot } from '@iptvnator/shared/interfaces/category-selection';

jest.mock('@iptvnator/services/source-sync/connection', () => ({
    ...jest.requireActual('@iptvnator/services/source-sync/connection'),
    sourceConnection: jest.fn(),
}));

describe('PwaXtreamDataSource category visibility', () => {
    let dataSource: PwaXtreamDataSource;
    const readSelection = jest.fn();
    let apiService: {
        getStreams: jest.Mock;
        getCategories: jest.Mock;
    };
    const credentials: XtreamCredentials = {
        serverUrl: 'http://localhost:3211',
        username: 'demo',
        password: 'secret',
    };

    beforeEach(() => {
        localStorage.clear();
        (sourceConnection as jest.Mock).mockReturnValue(null);
        readSelection.mockReset();

        apiService = {
            getStreams: jest.fn(),
            getCategories: jest.fn(),
        };
        TestBed.configureTestingModule({
            providers: [
                PwaXtreamDataSource,
                {
                    provide: CategorySelectionService,
                    useValue: { read: readSelection },
                },
                {
                    provide: ParentalLockService,
                    useValue: {
                        active: () => false,
                        lockedXtreamIds: () => [],
                    },
                },
                {
                    provide: XtreamApiService,
                    useValue: apiService,
                },
            ],
        });

        dataSource = TestBed.inject(PwaXtreamDataSource);
    });

    afterEach(() => {
        setActivePersonalScope('shared');
        localStorage.clear();
        (sourceConnection as jest.Mock).mockReturnValue(null);
        readSelection.mockReset();
    });

    it.each(['categories', 'content'] as const)(
        'rejects a cold %s response from a previous profile even after switching back',
        async (kind) => {
            (sourceConnection as jest.Mock).mockReturnValue({
                instanceId: 'server',
                apiUrl: 'https://example.test',
            });
            apiService.getCategories.mockResolvedValue([
                { category_id: '1', category_name: 'Synthetic group' },
            ]);
            apiService.getStreams.mockResolvedValue([
                { stream_id: 1, name: 'Synthetic item', category_id: '1' },
            ]);
            const pending =
                kind === 'categories'
                    ? dataSource.getCategories('source', credentials, 'vod')
                    : dataSource.getContent('source', credentials, 'movie');
            setActivePersonalScope(
                'profile:aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
            );
            setActivePersonalScope('shared');
            await expect(pending).rejects.toBeInstanceOf(
                PersonalScopeChangedError
            );
            expect(readSelection).not.toHaveBeenCalled();
        }
    );
    it('rejects a live search started under an earlier profile while channel visibility loads', async () => {
        const pending = dataSource.searchContent(
            'source',
            'synthetic',
            ['live'],
            true
        );
        setActivePersonalScope('profile:aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa');
        await expect(pending).rejects.toBeInstanceOf(PersonalScopeChangedError);
    });

    it('keeps locks authoritative when a local caller includes hidden categories', async () => {
        const lock = TestBed.inject(ParentalLockService);
        jest.spyOn(lock, 'active').mockReturnValue(true);
        jest.spyOn(lock, 'lockedXtreamIds').mockReturnValue([2]);
        apiService.getStreams.mockResolvedValue([
            { stream_id: 1, name: 'Synthetic available', category_id: '1' },
            { stream_id: 2, name: 'Synthetic locked', category_id: '002' },
        ]);
        const results = await dataSource.getContent(
            'source',
            credentials,
            'movie',
            undefined,
            undefined,
            { includeHidden: true }
        );
        expect(results).toMatchObject([{ stream_id: 1 }]);
    });

    it.each([
        ['categories', false],
        ['content', false],
        ['categories', true],
        ['content', true],
    ] as const)(
        'defers %s publication on a bootstrap relock while independent reads reject (cached: %s)',
        async (kind, cached) => {
            const lock = TestBed.inject(ParentalLockService);
            let version = 0;
            Object.defineProperty(lock, 'version', {
                configurable: true,
                value: () => version,
            });
            jest.spyOn(lock, 'active').mockImplementation(() => version > 0);
            jest.spyOn(lock, 'lockedXtreamIds').mockReturnValue([2]);
            apiService.getCategories.mockResolvedValue([
                { category_id: '1', category_name: 'Synthetic available' },
                { category_id: '002', category_name: 'Synthetic locked' },
            ]);
            apiService.getStreams.mockResolvedValue([
                { stream_id: 1, name: 'Synthetic available', category_id: '1' },
                { stream_id: 2, name: 'Synthetic locked', category_id: '002' },
            ]);
            const load = (sessionId?: string) =>
                kind === 'categories'
                    ? dataSource.getCategories('source', credentials, 'vod', {
                          sessionId,
                      })
                    : dataSource.getContent(
                          'source',
                          credentials,
                          'movie',
                          undefined,
                          undefined,
                          { sessionId }
                      );
            if (cached) await expect(load()).resolves.toHaveLength(2);
            const bootstrap = load('synthetic-import');
            const independent = load();
            version++;
            await Promise.all([
                expect(bootstrap).resolves.toEqual([]),
                expect(independent).rejects.toThrow('Catalog owner changed'),
            ]);

            // The deferred reload sees only allowed rows, without a refetch.
            await expect(load()).resolves.toMatchObject([{ category_id: '1' }]);
            expect(
                kind === 'categories'
                    ? apiService.getCategories
                    : apiService.getStreams
            ).toHaveBeenCalledTimes(cached ? 1 : 2);
        }
    );

    it.each(['categories', 'content'] as const)(
        'rejects retired %s producers before cache, progress, or result publication',
        async (kind) => {
            let release!: (value: unknown[]) => void;
            const held = new Promise<unknown[]>((resolve) => {
                release = resolve;
            });
            apiService.getCategories.mockReturnValue(held);
            apiService.getStreams.mockReturnValue(held);
            const progress = jest.fn(),
                total = jest.fn();
            const previous = activePersonalScope();
            const request =
                kind === 'categories'
                    ? dataSource.getCategories('source', credentials, 'vod')
                    : dataSource.getContent(
                          'source',
                          credentials,
                          'movie',
                          progress,
                          total
                      );
            const rejected = expect(request).rejects.toThrow(
                'The profile has changed'
            );
            try {
                setActivePersonalScope(
                    'profile:aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
                );
                setActivePersonalScope(previous);
                release([
                    {
                        category_id: '1',
                        category_name: 'Retired',
                        stream_id: 1,
                        name: 'Retired',
                    },
                ]);
                await rejected;
                expect(progress).not.toHaveBeenCalled();
                expect(total).not.toHaveBeenCalled();
                expect(await dataSource.hasContent('source', 'movie')).toBe(
                    false
                );
                if (kind === 'categories') {
                    apiService.getCategories.mockResolvedValueOnce([
                        { category_id: '2', category_name: 'Fresh' },
                    ]);
                    const fresh = await dataSource.getCategories(
                        'source',
                        credentials,
                        'vod'
                    );
                    expect(fresh.map((row) => row.category_id)).toEqual(['2']);
                    expect(apiService.getCategories).toHaveBeenCalledTimes(2);
                }
            } finally {
                setActivePersonalScope(previous);
            }
        }
    );

    it('uses the inherited and overridden synced selection before matching even with the legacy include-hidden toggle', async () => {
        (sourceConnection as jest.Mock).mockReturnValue({
            instanceId: 'server',
            apiUrl: 'https://example.test',
        });
        const selection: CategorySelectionSnapshot = {
            version: 1,
            address: {
                instanceId: 'server',
                sourceId: 'source',
                sourceIncarnation: 'incarnation',
                provider: 'xtream',
                section: 'movie',
                scope: 'profile:19aba9d5-1f35-4800-8e03-70a9eec81bcc',
            },
            baseline: {
                revision: 1,
                defaultEnabled: false,
                choices: [{ categoryId: '1', enabled: true }],
            },
            overrides: {
                revision: 1,
                choices: [
                    { categoryId: '1', enabled: false },
                    { categoryId: '2', enabled: true },
                ],
            },
            etag: '"selection"',
        };
        readSelection.mockResolvedValue(selection);
        apiService.getCategories.mockResolvedValue([
            { category_id: '1', category_name: 'Hidden' },
            { category_id: '2', category_name: 'Selected' },
            { category_id: '3', category_name: 'Unknown' },
            { category_name: 'Missing category' },
        ]);
        apiService.getStreams.mockResolvedValue([
            { stream_id: 1, name: 'Synthetic first', category_id: '1' },
            { stream_id: 2, name: 'Synthetic selected', category_id: '2' },
            { stream_id: 3, name: 'Synthetic third', category_id: '3' },
        ]);
        const categories = await dataSource.getCategories(
            'source',
            credentials,
            'vod'
        );
        expect(categories.map((category) => category.category_id)).toEqual([
            '2',
        ]);
        await dataSource.getContent('source', credentials, 'movie');
        const rows = await dataSource.searchContent(
            'source',
            'synthetic',
            ['movie'],
            false
        );
        expect(rows.map((row) => row.title)).toEqual(['Synthetic selected']);
        expect(
            (await dataSource.getAllCategories('source', 'movies')).length
        ).toBe(3);
    });

    it('rejects an outstanding lazy search if the active profile changes before selection arrives', async () => {
        (sourceConnection as jest.Mock).mockReturnValue({
            instanceId: 'server',
            apiUrl: 'https://example.test',
        });
        readSelection.mockResolvedValue(undefined);
        apiService.getStreams.mockResolvedValue([
            { stream_id: 1, name: 'Synthetic title', category_id: '1' },
        ]);
        await dataSource.getContent('source', credentials, 'movie');
        let entered!: () => void;
        let release!: () => void;
        const pending = new Promise<void>((resolve) => {
            entered = resolve;
        });
        const held = new Promise<void>((resolve) => {
            release = resolve;
        });
        readSelection.mockImplementation(async () => {
            entered();
            await held;
            return undefined;
        });
        const original = activePersonalScope();
        try {
            const request = dataSource.searchContent(
                'source',
                'synthetic',
                ['movie'],
                false
            );
            const rejected = expect(request).rejects.toThrow(
                'The profile has changed'
            );
            await pending;
            setActivePersonalScope(
                'profile:aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
            );
            release();
            await rejected;
        } finally {
            release();
            setActivePersonalScope(original);
        }
    });

    it('distinguishes exact raw provider keys 007 and 7 only for linked selection', async () => {
        (sourceConnection as jest.Mock).mockReturnValue({
            instanceId: 'server',
            apiUrl: 'https://example.test',
        });
        const selection: CategorySelectionSnapshot = {
            version: 1,
            address: {
                instanceId: 'server',
                sourceId: 'source',
                sourceIncarnation: 'inc',
                provider: 'xtream',
                section: 'movie',
                scope: 'shared',
            },
            baseline: {
                revision: 1,
                defaultEnabled: false,
                choices: [{ categoryId: '007', enabled: true }],
            },
            overrides: null,
            etag: '"raw"',
        };
        readSelection.mockResolvedValue(selection);
        apiService.getCategories.mockResolvedValue([
            { category_id: '007', category_name: 'Leading zero' },
            { category_id: '7', category_name: 'Plain seven' },
        ]);
        apiService.getStreams.mockResolvedValue([
            {
                stream_id: 1,
                name: 'Synthetic leading zero',
                category_id: '007',
            },
            { stream_id: 2, name: 'Synthetic plain seven', category_id: '7' },
        ]);
        expect(
            (await dataSource.getCategories('source', credentials, 'vod')).map(
                (row) => row.category_id
            )
        ).toEqual(['007']);
        await dataSource.getContent('source', credentials, 'movie');
        expect(
            (
                await dataSource.searchContent(
                    'source',
                    'synthetic',
                    ['movie'],
                    false
                )
            ).map((row) => row.title)
        ).toEqual(['Synthetic leading zero']);
        expect(
            (await dataSource.getAllCategories('source', 'movies')).map(
                (row) => [
                    row.xtream_id,
                    row.rawCategoryId ?? String(row.xtream_id),
                ]
            )
        ).toEqual([
            [7, '007'],
            [7, '7'],
        ]);
    });

    it.each([
        ['live', 'live', 'live', { stream_id: 1 }],
        ['vod', 'movie', 'movies', { stream_id: 1 }],
        ['series', 'series', 'series', { series_id: 1 }],
    ] as const)(
        'filters persisted %s visibility on cold and cached reads',
        async (categoryType, streamType, dbType, identity) => {
            apiService.getCategories.mockResolvedValue([
                { category_id: '007', category_name: 'Hidden genre' },
                { category_id: '8', category_name: 'Visible genre' },
            ]);
            apiService.getStreams.mockResolvedValue([
                { ...identity, name: 'Synthetic title', category_id: '007' },
            ]);
            localStorage.setItem(
                'xtream-category-visibility:source',
                JSON.stringify({
                    version: 1,
                    categories: [
                        { categoryType: dbType, xtreamId: 7, hidden: true },
                    ],
                })
            );

            expect(
                await dataSource.getCategories(
                    'source',
                    credentials,
                    categoryType
                )
            ).toEqual([{ category_id: '8', category_name: 'Visible genre' }]);
            expect(
                await dataSource.getContent(
                    'source',
                    credentials,
                    streamType,
                    undefined,
                    undefined,
                    { includeHidden: true }
                )
            ).toHaveLength(1);
            expect(
                await dataSource.getContent('source', credentials, streamType)
            ).toEqual([]);
            expect(
                await dataSource.getContent(
                    'source',
                    credentials,
                    streamType,
                    undefined,
                    undefined,
                    { includeHidden: true }
                )
            ).toHaveLength(1);
            expect(
                await dataSource.searchContent(
                    'source',
                    'synthetic',
                    [streamType],
                    true
                )
            ).toEqual([]);
            expect(
                await dataSource.searchContent(
                    'source',
                    'synthetic',
                    [streamType],
                    false
                )
            ).toHaveLength(1);
            expect(await dataSource.getAllCategories('source', dbType)).toEqual(
                [
                    expect.objectContaining({ xtream_id: 7, hidden: true }),
                    expect.objectContaining({ xtream_id: 8, hidden: false }),
                ]
            );
            expect(
                await dataSource.getContent(
                    'another-source',
                    credentials,
                    streamType
                )
            ).toHaveLength(1);

            localStorage.removeItem('xtream-category-visibility:source');
            expect(
                await dataSource.getContent('source', credentials, streamType)
            ).toHaveLength(1);
            expect(
                await dataSource.getCategories(
                    'source',
                    credentials,
                    categoryType
                )
            ).toHaveLength(2);
        }
    );
    it('keeps browsing available if storage is damaged and clears the preference on deletion', async () => {
        const key = 'xtream-category-visibility:source';
        localStorage.setItem(key, '{');
        apiService.getCategories.mockResolvedValue([
            { category_id: '7', category_name: 'Synthetic genre' },
            { category_id: '', category_name: 'Missing ID' },
        ]);
        expect(
            await dataSource.getCategories('source', credentials, 'live')
        ).toHaveLength(2);
        expect(await dataSource.getAllCategories('source', 'live')).toEqual([
            expect.objectContaining({ xtream_id: 7, hidden: false }),
        ]);
        await dataSource.deletePlaylist('source');
        expect(localStorage.getItem(key)).toBeNull();
    });
});
