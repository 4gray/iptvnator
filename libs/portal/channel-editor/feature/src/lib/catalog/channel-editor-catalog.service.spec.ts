import { linkedCategorySelection } from '@iptvnator/services/category-selection';
import { TestBed } from '@angular/core/testing';
import { MockStore, provideMockStore } from '@ngrx/store/testing';
import { XTREAM_DATA_SOURCE } from '@iptvnator/portal/xtream/data-access';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access/store';
import {
    StalkerItvCacheService,
    StalkerPortalRepairService,
    StalkerSessionService,
} from '@iptvnator/portal/stalker/data-access';
import {
    DatabaseService,
    DataService,
    ParentalLockService,
    PlaylistsService,
    readPwaXtreamVisibility,
    RuntimeCapabilitiesService,
    SourceActivityService,
    USER_DATA_STORAGE,
} from '@iptvnator/services';
import type { Playlist } from '@iptvnator/shared/interfaces';
import { of, throwError } from 'rxjs';
import {
    ChannelListUnsupportedError,
    type EditorCatalog,
} from './channel-editor-catalog.model';
import { ChannelEditorCatalogService } from './channel-editor-catalog.service';

jest.mock('@iptvnator/services/category-selection', () => ({
    linkedCategorySelection: jest.fn(),
}));

function setSelection(
    provider: 'm3u' | 'xtream',
    defaultEnabled: boolean,
    ...ids: string[]
) {
    jest.mocked(linkedCategorySelection).mockResolvedValueOnce({
        version: 1,
        address: {
            instanceId: 'test',
            sourceId,
            sourceIncarnation: 'initial',
            section: 'live',
            provider,
            scope: 'shared',
        },
        baseline: {
            revision: 1,
            defaultEnabled,
            choices: ids.map((categoryId) => ({ categoryId, enabled: true })),
        },
        overrides: null,
        etag: '"one"',
    });
}

const sourceId = 'synthetic-source';

describe('ChannelEditorCatalogService', () => {
    let playlist: Partial<Playlist> | undefined;
    let locked: Set<string>;
    const isLocked = (...args: unknown[]) => locked.has(String(args.at(-1)));
    const updatePlaylistMeta = jest.fn(() => of({}));
    const updateCategoryVisibility = jest.fn(async () => true);
    const updateStalkerCategoryVisibility = jest.fn(() =>
        of({ hiddenStalkerCategories: { itv: ['1', '2'] } })
    );
    const xtreamStore = {
        currentPlaylist: jest.fn((): { id: string } | null => null),
        reloadCategories: jest.fn(async () => undefined),
        reloadCachedContent: jest.fn(async () => undefined),
    };
    const runtime = { supportsXtreamSqliteDataSource: true };
    const dataSource = {
        getPlaylist: jest.fn(async () => ({ id: sourceId })),
        getCategories: jest.fn(async () => []),
        getContent: jest.fn(),
        getAllCategories: jest.fn(),
    };
    const portal = {
        ensureLoaded: jest.fn(async () => undefined),
        getChannels: jest.fn(),
        isUnsupported: jest.fn(() => false),
        progressOf: () => null,
    };
    const sendIpcEvent = jest.fn();

    const load = (): Promise<EditorCatalog> =>
        TestBed.inject(ChannelEditorCatalogService).load(
            sourceId,
            new AbortController().signal
        );
    const channelsOf = (catalog: EditorCatalog) =>
        catalog.channels.map(({ name, category }) => [name, category]);

    beforeEach(() => {
        jest.clearAllMocks();
        locked = new Set();
        runtime.supportsXtreamSqliteDataSource = true;
        TestBed.configureTestingModule({
            providers: [
                provideMockStore(),
                {
                    provide: PlaylistsService,
                    useValue: {
                        getPlaylistById: () => of(playlist),
                        updatePlaylistMeta,
                        updateStalkerCategoryVisibility,
                    },
                },
                {
                    provide: ParentalLockService,
                    useValue: {
                        initialize: async () => undefined,
                        isM3uGroupLocked: isLocked,
                        isStalkerCategoryLocked: isLocked,
                        isXtreamCategoryLocked: isLocked,
                    },
                },
                { provide: XTREAM_DATA_SOURCE, useValue: dataSource },
                {
                    provide: XtreamStore,
                    useValue: xtreamStore,
                },
                {
                    provide: DatabaseService,
                    useValue: { updateCategoryVisibility },
                },
                {
                    provide: SourceActivityService,
                    useValue: {
                        runWhenIdle: (_id: string, run: () => unknown) => run(),
                    },
                },
                {
                    provide: RuntimeCapabilitiesService,
                    useValue: runtime,
                },
                { provide: USER_DATA_STORAGE, useValue: localStorage },
                { provide: StalkerItvCacheService, useValue: portal },
                {
                    provide: StalkerSessionService,
                    useValue: { ensureToken: async () => ({ token: null }) },
                },
                {
                    provide: StalkerPortalRepairService,
                    useValue: {
                        applyOverride: (source: Playlist) => source,
                        shouldAttemptRepair: () => false,
                    },
                },
                { provide: DataService, useValue: { sendIpcEvent } },
            ],
        });
    });

    describe('M3U', () => {
        const channel = (name: string, group: string) => ({
            id: name,
            name,
            url: `https://fixture.invalid/${name}`,
            group: { title: group },
            tvg: { id: name === 'Alpha' ? 'alpha.synthetic' : '', logo: '' },
        });

        beforeEach(() => {
            const items = [
                channel('Alpha', 'News'),
                channel('Beta', 'News '),
                channel('Gamma', 'Sports'),
                channel('Delta', ''),
            ];
            playlist = {
                _id: sourceId,
                title: 'Synthetic M3U',
                hiddenGroupTitles: ['Sports'],
                playlist: { items },
                channelVisibility: {
                    version: 1,
                    entries: {},
                    rules: [],
                    onlySelected: [],
                    added: {
                        'https://fixture.invalid/Beta\nBeta': Date.now(),
                    },
                },
            } as unknown as Playlist;
        });

        it('keeps only the exact selected M3U groups in the channel editor', async () => {
            setSelection('m3u', false, 'News ', 'Sports');
            const catalog = await load();
            expect(channelsOf(catalog)).toEqual([
                ['Beta', 'News'],
                ['Gamma', 'Sports'],
            ]);
            expect(catalog.categories.map((row) => row.hidden)).toEqual([
                false,
                false,
            ]);
            expect(catalog.categoriesManagedRemotely).toBe(true);
            expect(catalog.allCategoryKeys).toEqual(['News', 'Sports', '']);
        });

        it('groups by trimmed title and marks what a refresh added', async () => {
            const catalog = await load();
            expect(channelsOf(catalog)).toEqual([
                ['Alpha', 'News'],
                ['Beta', 'News'],
                ['Gamma', 'Sports'],
                ['Delta', ''],
            ]);
            expect(catalog.categories).toEqual([
                { key: 'News', name: 'News', hidden: false },
                { key: 'Sports', name: 'Sports', hidden: true },
                { key: '', name: '', hidden: false },
            ]);
            expect(catalog.channels.map(({ isNew }) => isNew)).toEqual([
                false,
                true,
                false,
                false,
            ]);
            expect(catalog.guideMappingKey(catalog.channels[0])).toBe(
                'alpha.synthetic'
            );
            expect(catalog.toFavorite(catalog.channels[0])).toMatchObject({
                sourceType: 'm3u',
                playlistId: sourceId,
                streamUrl: 'https://fixture.invalid/Alpha',
            });
        });

        it('leaves out locked groups but still knows them', async () => {
            locked.add('Sports');
            const catalog = await load();
            expect(channelsOf(catalog)).toHaveLength(3);
            expect(catalog.categories.map(({ key }) => key)).toEqual([
                'News',
                '',
            ]);
            expect(catalog.allCategoryKeys).toContain('Sports');
        });

        it('hides a group under each way the playlist spells it', async () => {
            await (await load()).setCategoriesHidden(['News'], true);
            expect(updatePlaylistMeta).toHaveBeenCalledWith({
                _id: sourceId,
                hiddenGroupTitles: ['Sports', 'News', 'News '],
            });
        });

        it('does not save a rejected change with the next one', async () => {
            const catalog = await load();
            updatePlaylistMeta.mockReturnValueOnce(
                throwError(() => new Error('Synthetic write failure'))
            );
            await expect(
                catalog.setCategoriesHidden(['News'], true)
            ).rejects.toThrow();
            await catalog.setCategoriesHidden([''], true);
            expect(updatePlaylistMeta).toHaveBeenLastCalledWith({
                _id: sourceId,
                hiddenGroupTitles: ['Sports', ''],
            });
        });
    });

    describe('Xtream', () => {
        beforeEach(() => {
            playlist = {
                _id: sourceId,
                title: 'Synthetic Xtream',
                serverUrl: 'https://fixture.invalid',
            } as Playlist;
            dataSource.getContent.mockResolvedValue([
                {
                    xtream_id: 11,
                    category_id: 501,
                    title: 'Alpha',
                    added: String(Math.floor(Date.now() / 1000)),
                    epg_channel_id: 'alpha.synthetic',
                },
                { xtream_id: 12, category_id: 502, title: 'Beta', added: '1' },
            ]);
            dataSource.getAllCategories.mockResolvedValue([
                { id: 501, xtream_id: 7, name: 'News', hidden: 0 },
                { id: 502, xtream_id: 8, name: 'Sports', hidden: 1 },
            ]);
        });

        it('excludes conflicting SQLite categories even when new groups are enabled by default', async () => {
            dataSource.getAllCategories.mockResolvedValueOnce([
                {
                    id: 501,
                    xtream_id: 7,
                    rawCategoryId: '',
                    name: 'Group A',
                    hidden: 0,
                },
                {
                    id: 502,
                    xtream_id: 8,
                    rawCategoryId: '008',
                    name: 'Group B',
                    hidden: 0,
                },
            ]);
            setSelection('xtream', true);
            const catalog = await load();
            expect(catalog.categories.map(({ key }) => key)).toEqual(['8']);
            expect(catalog.channels.map(({ category }) => category)).toEqual([
                '8',
            ]);
        });

        it('respects linked Xtream category IDs instead of the local hidden flag', async () => {
            dataSource.getAllCategories.mockResolvedValueOnce([
                { id: 501, xtream_id: 7, name: 'Group A', hidden: 0 },
                {
                    id: 502,
                    xtream_id: 8,
                    rawCategoryId: '008',
                    name: 'Group B',
                    hidden: 1,
                },
            ]);
            setSelection('xtream', false, '008', '7');
            const catalog = await load();
            expect(channelsOf(catalog)).toEqual([['Beta', '8']]);
            expect(catalog.categories).toEqual([
                { key: '8', name: 'Group B', hidden: false },
            ]);
            expect(catalog.categoriesManagedRemotely).toBe(true);
        });

        it('names categories by the provider id a refresh keeps', async () => {
            const catalog = await load();
            expect(channelsOf(catalog)).toEqual([
                ['Alpha', '7'],
                ['Beta', '8'],
            ]);
            expect(catalog.categories).toEqual([
                { key: '7', name: 'News', hidden: false },
                { key: '8', name: 'Sports', hidden: true },
            ]);
            expect(catalog.channels.map(({ isNew }) => isNew)).toEqual([
                true,
                false,
            ]);
            expect(catalog.toFavorite(catalog.channels[0])).toMatchObject({
                sourceType: 'xtream',
                xtreamId: 11,
            });
        });

        it('imports the categories before the channels that need them', async () => {
            await load();
            expect(
                dataSource.getCategories.mock.invocationCallOrder[0]
            ).toBeLessThan(dataSource.getContent.mock.invocationCallOrder[0]);
            expect(dataSource.getContent.mock.lastCall?.at(-1)).toMatchObject({
                includeHidden: true,
            });
        });

        it('leaves out locked categories and saves visibility by row', async () => {
            locked.add('8');
            const catalog = await load();
            expect(channelsOf(catalog)).toEqual([['Alpha', '7']]);
            expect(catalog.allCategoryKeys).toEqual(['7', '8']);
            await catalog.setCategoriesHidden(['7'], true);
            expect(updateCategoryVisibility).toHaveBeenCalledWith(
                [501],
                true,
                true
            );
            updateCategoryVisibility.mockResolvedValueOnce(false);
            await expect(
                catalog.setCategoriesHidden(['7'], false)
            ).rejects.toThrow();
        });

        it('keeps category choices of the browser and refreshes an open source', async () => {
            localStorage.clear();
            runtime.supportsXtreamSqliteDataSource = false;
            xtreamStore.currentPlaylist.mockReturnValue({ id: sourceId });
            dataSource.getContent.mockResolvedValue([
                { stream_id: 11, category_id: '7', name: 'Alpha' },
            ]);
            const catalog = await load();
            expect(channelsOf(catalog)).toEqual([['Alpha', '7']]);
            await catalog.setCategoriesHidden(['7'], true);
            expect(updateCategoryVisibility).not.toHaveBeenCalled();
            expect(
                readPwaXtreamVisibility(localStorage, sourceId)
            ).toContainEqual(
                expect.objectContaining({ categoryType: 'live', xtreamId: 7 })
            );
            expect(xtreamStore.reloadCategories).toHaveBeenCalled();
            expect(xtreamStore.reloadCachedContent).toHaveBeenCalled();
            xtreamStore.currentPlaylist.mockReturnValue(null);
            localStorage.clear();
        });

        it('fails without credentials', async () => {
            dataSource.getPlaylist.mockResolvedValueOnce(
                null as unknown as { id: string }
            );
            await expect(load()).rejects.toThrow('Source unavailable');
        });
    });

    describe('Stalker', () => {
        beforeEach(() => {
            playlist = {
                _id: sourceId,
                title: 'Synthetic portal',
                portalUrl: 'https://portal.fixture.invalid/portal.php',
                macAddress: '02:00:00:00:00:42',
                hiddenStalkerCategories: { itv: ['2'] },
            } as Playlist;
            sendIpcEvent.mockResolvedValue({
                js: [
                    { id: '*', title: 'All' },
                    { id: '1', title: 'News' },
                    { id: '2', title: 'Sports' },
                ],
            });
            portal.getChannels.mockReturnValue([
                { id: '31', name: 'Alpha', tv_genre_id: '1', cmd: 'x' },
                { id: '32', name: 'Beta', tv_genre_id: '2', cmd: 'y' },
            ]);
        });

        it('lists the genres and channels of the portal', async () => {
            const catalog = await load();
            expect(channelsOf(catalog)).toEqual([
                ['Alpha', '1'],
                ['Beta', '2'],
            ]);
            expect(catalog.categories).toEqual([
                { key: '1', name: 'News', hidden: false },
                { key: '2', name: 'Sports', hidden: true },
            ]);
            expect(catalog.toFavorite(catalog.channels[0])).toMatchObject({
                sourceType: 'stalker',
                stalkerId: '31',
                stalkerCmd: 'x',
            });
        });

        it('leaves out locked genres and saves the hidden ones', async () => {
            locked.add('2');
            const dispatch = jest.spyOn(TestBed.inject(MockStore), 'dispatch');
            const catalog = await load();
            expect(channelsOf(catalog)).toEqual([['Alpha', '1']]);
            expect(catalog.allCategoryKeys).toEqual(['1', '2']);
            await catalog.setCategoriesHidden(['1'], true);
            expect(updateStalkerCategoryVisibility).toHaveBeenLastCalledWith(
                sourceId,
                { itv: { hide: ['1'], show: [] } }
            );
            expect(dispatch).toHaveBeenCalledWith(
                expect.objectContaining({
                    playlistId: sourceId,
                    hiddenStalkerCategories: { itv: ['1', '2'] },
                })
            );
            await catalog.setCategoriesHidden(['1'], false);
            expect(updateStalkerCategoryVisibility).toHaveBeenLastCalledWith(
                sourceId,
                { itv: { hide: [], show: ['1'] } }
            );
        });

        it('tells an unsupported portal from a failed load', async () => {
            portal.getChannels.mockReturnValue(null);
            await expect(load()).rejects.not.toBeInstanceOf(
                ChannelListUnsupportedError
            );
            portal.isUnsupported.mockReturnValueOnce(true);
            await expect(load()).rejects.toBeInstanceOf(
                ChannelListUnsupportedError
            );
        });
    });

    it('fails for a source that is gone', async () => {
        playlist = undefined;
        await expect(load()).rejects.toThrow('Source unavailable');
    });
});
