import { Injector } from '@angular/core';
import { CategorySelectionService } from '../category-selection/category-selection.service';
import {
    sourceAuthorization,
    rejectSourceInstance,
    assertSourceRequestAllowed,
    sourceVerificationRefusal,
} from './source-authorization';
import { saveBrowserSourceConnection } from './source-browser-settings';
import { TestBed } from '@angular/core/testing';
import { LazySnackBar } from '../lazy-snack-bar/lazy-snack-bar';
import { TranslateService } from '@ngx-translate/core';
import { NgxIndexedDBService } from 'ngx-indexed-db';
import {
    type Playlist,
    type SourceDefinition,
    type SourceServerRequest,
} from '@iptvnator/shared/interfaces';
import { applySourceDefinition } from '@iptvnator/shared/interfaces/source-definition';
import { DataService } from '../data.service';
import { PLAYLIST_DELETE_CLEANUP } from '../playlist-delete-cleanup.token';
import { withPlaylistTextTransfer } from '../playlist-text-transfer-store';
import {
    PlaylistStorageBackend,
    type PlaylistDocumentStore,
} from '../playlist-storage-backend';
import { RuntimeCapabilitiesService } from '../runtime-capabilities.service';
import { requestSourceServer } from './source-api';
import { sourceConnection, prepareSourceConnection } from './source-connection';
import { SourceSyncService } from './source-sync.service';
import type { SyncedPlaylistStore } from './synced-playlist-store';
import { FavoritesSyncClient } from '../favorites-sync/favorites-sync-client';
import type {
    FavoriteLocalRecord,
    FavoriteLocalStore,
} from '@iptvnator/shared/interfaces/favorites-sync';
import { sourceProfileStorageKey } from './source-profile-storage';

const ERROR_TOAST = expect.objectContaining({
    politeness: 'assertive',
    panelClass: expect.arrayContaining(['app-notification--error']),
});

jest.mock('./source-api', () => ({ requestSourceServer: jest.fn() }));
jest.mock('./source-connection', () => ({
    ...jest.requireActual('./source-connection'),
    sourceConnection: jest.fn(),
}));

const source: SourceDefinition = {
    id: 'a',
    title: 'NAS source',
    kind: 'xtream',
    serverUrl: 'https://panel.test',
    username: 'user',
    password: 'synthetic-secret',
};
const instance = {
    service: 'iptvnator',
    apiVersion: 1,
    instanceId: 'nas',
    storage: 'server',
    capabilities: ['sources-v1'],
};

describe('source synchronization lifecycle', () => {
    let rows: Map<string, Playlist>;
    let receipt: string | null;
    let inventory: SourceDefinition[];
    let revision: string;
    let service: SourceSyncService;
    let store: SyncedPlaylistStore;
    let cleanup: jest.Mock;
    let finish: jest.Mock;
    let notify: jest.Mock;
    let request: jest.Mock;
    let fetchPlaylistDefinition: jest.Mock;
    let persistReceipt: jest.Mock;

    beforeEach(() => {
        localStorage.clear();
        rows = new Map();
        receipt = null;
        inventory = [];
        revision = '"inventory-1"';
        cleanup = jest.fn();
        finish = jest.fn();
        notify = jest.fn().mockResolvedValue(null);
        fetchPlaylistDefinition = jest.fn();
        persistReceipt = jest.fn(async (_key: string, value: string) => {
            receipt = value;
            return { success: true };
        });
        (sourceConnection as jest.Mock).mockReturnValue({
            apiUrl: 'https://nas.test/api',
            instanceId: 'nas',
        });
        request = requestSourceServer as jest.Mock;
        request
            .mockReset()
            .mockImplementation(async (command: SourceServerRequest) => {
                if (command.operation === 'instance')
                    return { status: 200, body: instance };
                if (command.operation === 'list')
                    return command.revision === revision
                        ? { status: 304 }
                        : {
                              status: 200,
                              etag: revision,
                              body: {
                                  entries: inventory.map((source) => ({
                                      source: { ...source, rawM3u: undefined },
                                      revision,
                                  })),
                              },
                          };
                if (command.operation === 'get')
                    return {
                        status: 200,
                        etag: revision,
                        body: inventory.find((row) => row.id === command.id),
                    };
                return { status: 412, body: { code: 'source_conflict' } };
            });
        const local = {
            dbGetAppPlaylist: async (id: string) =>
                structuredClone(rows.get(id) ?? null),
            dbGetAppPlaylists: async () => [...rows.values()],
            dbUpsertAppPlaylist: async (row: Playlist) => {
                rows.set(row._id, structuredClone(row));
                return { success: true };
            },
            dbDeletePlaylist: async (id: string) => {
                rows.delete(id);
                return { success: true };
            },
            dbDeleteAllPlaylists: async () => {
                rows.clear();
                return { success: true };
            },
            dbGetAppState: async () => receipt,
            dbSetAppState: persistReceipt,
        };
        TestBed.configureTestingModule({
            providers: [
                SourceSyncService,
                {
                    provide: PlaylistStorageBackend,
                    useValue: {
                        localDocumentStore: () => local,
                        installServerStore: (value: SyncedPlaylistStore) => {
                            store = value;
                        },
                        finishServerInitialization: finish,
                    },
                },
                {
                    provide: RuntimeCapabilitiesService,
                    useValue: { supportsXtreamSqliteDataSource: false },
                },
                { provide: NgxIndexedDBService, useValue: {} },
                { provide: DataService, useValue: { fetchPlaylistDefinition } },
                { provide: LazySnackBar, useValue: { open: notify } },
                {
                    provide: TranslateService,
                    useValue: { instant: (key: string) => key },
                },
                { provide: PLAYLIST_DELETE_CLEANUP, useValue: [cleanup] },
            ],
        });
        service = TestBed.inject(SourceSyncService);
    });
    afterEach(() => TestBed.resetTestingModule());

    it('retires persisted favorite context on source replacement while retaining unrelated contexts and metadata-only edits', async () => {
        inventory = [source];
        await service.initialize();
        await service.refresh();
        const key = 'iptvnator-server:nas:favorites-contexts-v1';
        const contexts = [
            { sourceId: 'a', sourceIncarnation: 'old', provider: 'xtream' },
            {
                sourceId: 'synthetic-other',
                sourceIncarnation: 'other',
                provider: 'm3u',
            },
        ];
        localStorage.setItem(key, JSON.stringify(contexts));
        inventory = [{ ...source, title: 'Synthetic renamed source' }];
        revision = '"inventory-2"';
        await service.refresh();
        expect(JSON.parse(localStorage.getItem(key)!)).toEqual(contexts);
        inventory = [{ ...source, username: 'synthetic-replacement-account' }];
        revision = '"inventory-3"';
        await service.refresh();
        expect(rows.get('a')?.username).toBe('synthetic-replacement-account');
        expect(JSON.parse(localStorage.getItem(key)!)).toEqual([contexts[1]]);
    });

    it('does not reuse an orphaned favorite context when a source ID is recreated without a local row', async () => {
        const key = 'iptvnator-server:nas:favorites-contexts-v1';
        localStorage.setItem(
            key,
            JSON.stringify([
                { sourceId: 'a', sourceIncarnation: 'old', provider: 'xtream' },
            ])
        );
        inventory = [{ ...source, username: 'synthetic-recreated-account' }];
        await service.initialize();
        await service.refresh();
        expect(rows.get('a')?.username).toBe('synthetic-recreated-account');
        expect(JSON.parse(localStorage.getItem(key)!)).toEqual([]);
    });

    it.each([
        {
            rejected: { ...instance, instanceId: 'synthetic-replacement' },
            native: false,
        },
        { rejected: { ...instance, storage: 'none' }, native: false },
        {
            rejected: { ...instance, instanceId: 'synthetic-replacement' },
            native: true,
        },
        { rejected: { ...instance, storage: 'none' }, native: true },
    ])(
        'blocks cached favorite edits after refresh rejects discovery (%j)',
        async ({ rejected, native }) => {
            const originalElectron = window.electron;
            try {
                Reflect.deleteProperty(window, 'electron');
                const bridge = jest.fn(async () => {
                    throw new Error('SOURCE_SYNC.INSTANCE_CHANGED');
                });
                if (native)
                    Object.defineProperty(window, 'electron', {
                        configurable: true,
                        writable: true,
                        value: {
                            sourceSyncRequest: bridge,
                            sourceSyncConnection: () => sourceConnection(),
                        },
                    });
                saveBrowserSourceConnection(
                    sourceConnection()!,
                    'synthetic-token'
                );
                await prepareSourceConnection();
                inventory = [source];
                await service.initialize();
                await service.refresh();
                request.mockResolvedValueOnce({ status: 200, body: rejected });
                await service.refresh();
                expect(service.errorKey()).toMatch(
                    /SOURCE_SYNC\.(INSTANCE_CHANGED|INCOMPATIBLE)/
                );
                let record: FavoriteLocalRecord | null = null;
                const mutate = jest.fn(
                    async (
                        _address: unknown,
                        change: (
                            current: FavoriteLocalRecord | null
                        ) => FavoriteLocalRecord
                    ) => (record = change(record))
                );
                const favorites: FavoriteLocalStore = {
                    read: async () => record,
                    entries: async () => [],
                    pending: async () => record?.pending ?? [],
                    mutate,
                };
                const client = new FavoritesSyncClient(favorites, {
                    instanceId: 'nas',
                    deviceId: 'synthetic-device',
                    consent: () => 'generation',
                    contexts: [
                        {
                            sourceId: 'a',
                            sourceIncarnation: 'first',
                            provider: 'xtream',
                        },
                    ],
                    request:
                        jest.requireActual('./source-api').requestSourceServer,
                    changed: () => undefined,
                    remember: () => undefined,
                });
                await expect(
                    client.set(
                        'a',
                        { provider: 'xtream', kind: 'movie', id: '42' },
                        true
                    )
                ).rejects.toThrow();
                expect(mutate).not.toHaveBeenCalled();
                expect(await favorites.pending()).toHaveLength(0);
                expect(bridge).not.toHaveBeenCalled();
                await service.refresh();
                expect(sourceVerificationRefusal()).toBeUndefined();
                expect(() =>
                    assertSourceRequestAllowed('https://nas.test/api/xtream')
                ).not.toThrow();
            } finally {
                window.electron = originalElectron;
                sessionStorage.clear();
                localStorage.clear();
                await prepareSourceConnection();
            }
        }
    );

    it.each(['created', 'replaced'] as const)(
        'does not prune a source %s by another tab while an older inventory materializes',
        async (mutation) => {
            const id = 'sibling-source';
            const before = {
                ...applySourceDefinition({ ...source, id }),
                sourceSyncRevision: '"old"',
            };
            if (mutation === 'replaced') rows.set(id, before);
            inventory = [
                {
                    id: 'slow',
                    title: 'Slow M3U',
                    kind: 'm3u-url',
                    url: 'https://provider.test/slow.m3u',
                },
            ];
            const newer = {
                ...before,
                sourceSyncRevision: '"newer"',
                favorites: ['new-device-favorite'],
            };
            fetchPlaylistDefinition.mockImplementation(async () => {
                // Separate tab storage writes are not serialized by this store's tail.
                rows.set(id, newer);
                return { playlist: { items: [] }, count: 0 };
            });
            await service.initialize();
            await service.refresh();
            expect(rows.get(id)).toEqual(newer);
            expect(cleanup).not.toHaveBeenCalledWith(id);
            expect(
                localStorage.getItem(
                    sourceProfileStorageKey(`source-sync-cleanup:${id}`)
                )
            ).toBeNull();
        }
    );

    it.each(['reject', 'unsuccessful'])(
        'retries the inventory after a %s initialization receipt write without publishing false readiness',
        async (failure) => {
            inventory = [source];
            if (failure === 'reject')
                persistReceipt.mockRejectedValueOnce(
                    new Error('synthetic storage failure')
                );
            else persistReceipt.mockResolvedValueOnce({ success: false });
            const changed = jest.fn();
            service.changes.subscribe(changed);
            await service.initialize();
            await service.refresh();
            expect(service.state()).toBe('offline');
            await expect(store.dbGetAppPlaylists()).rejects.toThrow(
                'SOURCE_SYNC.OFFLINE'
            );
            expect(changed).not.toHaveBeenCalled();
            expect(receipt).toBeNull();
            await service.refresh();
            expect(service.state()).toBe('connected');
            await expect(store.dbGetAppPlaylists()).resolves.toHaveLength(1);
            expect(receipt).toBe('1');
            expect(changed).toHaveBeenCalledTimes(1);
            await service.refresh();
            expect(changed).toHaveBeenCalledTimes(1);
        }
    );

    it('runs non-SQL cleanup hooks when a source is remotely deleted from a native projection', async () => {
        Object.assign(TestBed.inject(RuntimeCapabilitiesService), {
            supportsXtreamSqliteDataSource: true,
        });
        rows.set(
            'removed',
            applySourceDefinition({ ...source, id: 'removed' })
        );
        await service.initialize();
        await service.refresh();
        expect(rows.has('removed')).toBe(false);
        expect(cleanup).toHaveBeenCalledWith('removed');
    });

    it('starts on the desktop store that reads a playlist in two parts', async () => {
        const backend = TestBed.inject(PlaylistStorageBackend);
        const local = backend.localDocumentStore() as PlaylistDocumentStore;
        // Frozen like the object the preload exposes to the page.
        const bridge = Object.freeze({
            ...local,
            splitPlaylistReadEnabled: true,
            dbGetAppPlaylist: async (
                id: string,
                operationId?: string,
                options?: { split?: boolean }
            ) => {
                const playlist = await local.dbGetAppPlaylist(id, operationId);
                return options?.split && playlist
                    ? { playlist, document: null, channels: null }
                    : playlist;
            },
        }) as unknown as PlaylistDocumentStore;
        Object.assign(backend, {
            localDocumentStore: () => withPlaylistTextTransfer(bridge),
        });
        rows.set(
            'removed',
            applySourceDefinition({ ...source, id: 'removed' })
        );

        await service.initialize();
        await service.refresh();

        expect(rows.has('removed')).toBe(false);
        expect(cleanup).toHaveBeenCalledWith('removed');
    });

    it('prunes native payload-free metadata even though it omits the source revision', async () => {
        rows.set('removed', {
            ...applySourceDefinition({ ...source, id: 'removed' }),
            sourceSyncRevision: '"stored-in-payload"',
        });
        const initialization = service.initialize();
        store.local.dbGetAppPlaylistMetas = async () =>
            [...rows.values()].map((row) => {
                const meta = { ...row };
                delete meta.playlist;
                delete meta.sourceSyncRevision;
                return meta;
            });
        await initialization;
        await service.refresh();
        expect(rows.has('removed')).toBe(false);
        expect(cleanup).toHaveBeenCalledWith('removed');
    });
    it('releases incomplete-profile reads before cleanup can await settings initialization', async () => {
        receipt = null;
        rows.set(
            'removed',
            applySourceDefinition({ ...source, id: 'removed' })
        );
        let release!: () => void;
        const gate = new Promise<void>((resolve) => {
            release = resolve;
        });
        finish.mockImplementation(release);
        let cleanupStarted!: () => void;
        const started = new Promise<void>((resolve) => {
            cleanupStarted = resolve;
        });
        cleanup.mockImplementation(async () => {
            cleanupStarted();
            await gate;
        });
        await service.initialize();
        const refreshing = service.refresh();
        try {
            await started;
            expect(finish).toHaveBeenCalled();
            await expect(store.dbGetAppPlaylists()).rejects.toThrow(
                'SOURCE_SYNC.OFFLINE'
            );
        } finally {
            release();
            await refreshing;
        }
        expect(service.state()).toBe('connected');
    });

    it('retries failed cleanup after the local source row is gone, before projecting a reused ID', async () => {
        Object.assign(TestBed.inject(RuntimeCapabilitiesService), {
            supportsXtreamSqliteDataSource: true,
        });
        rows.set(
            'removed',
            applySourceDefinition({ ...source, id: 'removed' })
        );
        cleanup.mockRejectedValueOnce(new Error('lock store unavailable'));
        await service.initialize();
        await service.refresh();
        expect(rows.has('removed')).toBe(false);
        expect(service.state()).toBe('offline');
        inventory = [{ ...source, id: 'removed', title: 'Reused ID' }];
        await service.refresh();
        expect(cleanup).toHaveBeenCalledTimes(2);
        expect(service.state()).toBe('connected');
        expect(rows.get('removed')?.title).toBe('Reused ID');
    });
    it('finishes pending cleanup from another context before accepting a reused source ID', async () => {
        await service.initialize();
        await service.refresh();
        const id = 'reused';
        localStorage.setItem(
            sourceProfileStorageKey(`source-sync-cleanup:${id}`),
            '1'
        );
        request.mockClear();
        request.mockResolvedValueOnce({
            status: 200,
            body: { ...source, id },
            etag: '"created"',
        });
        await store.dbUpsertAppPlaylist(
            applySourceDefinition({ ...source, id })
        );
        expect(cleanup).toHaveBeenCalledWith(id);
        expect(cleanup.mock.invocationCallOrder[0]).toBeLessThan(
            request.mock.invocationCallOrder[0]
        );
        expect(rows.get(id)?.title).toBe(source.title);
        expect(
            localStorage.getItem(
                sourceProfileStorageKey(`source-sync-cleanup:${id}`)
            )
        ).toBeNull();
    });

    it('projects changed sources and portable uploads, retains local activity and cleans remote deletions', async () => {
        rows.set('a', {
            ...applySourceDefinition(source),
            title: 'Old title',
            favorites: ['private'],
        });
        rows.set(
            'removed',
            applySourceDefinition({ ...source, id: 'removed' })
        );
        inventory = [
            source,
            {
                id: 'file',
                title: 'Portable upload',
                kind: 'm3u-text',
                rawM3u: '#EXTM3U\n#EXTINF:-1,Shared channel\nhttps://streams.test/shared.ts',
            },
        ];
        const changed = jest.fn();
        service.changes.subscribe(changed);
        await service.initialize();
        await service.refresh();
        expect(service.state()).toBe('connected');
        expect(finish).toHaveBeenCalled();
        expect(rows.get('a')).toMatchObject({
            title: 'NAS source',
            favorites: ['private'],
            sourceSyncRevision: revision,
        });
        expect(rows.get('file')?.playlist?.items[0].name).toBe(
            'Shared channel'
        );
        expect(rows.has('removed')).toBe(false);
        expect(cleanup).toHaveBeenCalledWith('removed');
        expect([...service.sourceIds()]).toEqual(['a', 'file']);
        await service.refresh();
        expect(changed).toHaveBeenCalledTimes(1);
        expect(
            request.mock.calls.filter(
                ([command]) => command.operation === 'get'
            )
        ).toHaveLength(1);
    });

    it('recovers an initially locked empty library and releases startup without a false empty success', async () => {
        request.mockImplementationOnce(async () => ({ status: 401 }));
        const changed = jest.fn();
        service.changes.subscribe(changed);
        await service.initialize();
        await service.refresh();
        expect(service.state()).toBe('locked');
        expect(service.errorKey()).toBe('SOURCE_SYNC.LOCKED');
        expect(finish).toHaveBeenCalled();
        await expect(store.dbGetAppPlaylists()).rejects.toThrow(
            'SOURCE_SYNC.OFFLINE'
        );
        await service.refresh();
        expect(service.state()).toBe('connected');
        await expect(store.dbGetAppPlaylists()).resolves.toEqual([]);
        expect(changed).toHaveBeenCalledTimes(1);
    });
    it.each(['network error', 'HTTP 503'])(
        'reports an outage instead of a previous access denial after %s',
        async (failure) => {
            await service.initialize();
            await service.refresh();
            request
                .mockResolvedValueOnce({ status: 200, body: instance })
                .mockResolvedValueOnce({ status: 401 });
            await service.refresh();
            expect(service.state()).toBe('locked');

            if (failure === 'network error')
                request.mockRejectedValueOnce(new Error('SOURCE_SYNC.OFFLINE'));
            else request.mockResolvedValueOnce({ status: 503 });
            await service.refresh();
            expect(service.state()).toBe('offline');
            expect(service.errorKey()).toBe('SOURCE_SYNC.OFFLINE');

            await service.refresh();
            expect(service.state()).toBe('connected');
        }
    );

    it.each([false, true])(
        'retries an unavailable URL without a NAS revision change (persisted failure: %s)',
        async (persisted) => {
            const urlSource: SourceDefinition = {
                id: 'url',
                title: 'Provider',
                kind: 'm3u-url',
                url: 'https://provider.test/list.m3u',
            };
            inventory = [urlSource];
            if (persisted)
                rows.set('url', {
                    ...applySourceDefinition(urlSource),
                    sourceSyncBase: urlSource,
                    sourceSyncRevision: revision,
                    sourceSyncPending: true,
                    playlist: { items: [] },
                    count: 0,
                });
            fetchPlaylistDefinition
                .mockRejectedValueOnce(new Error('provider offline'))
                .mockResolvedValue({
                    playlist: {
                        header: { raw: '#EXTM3U' },
                        items: [{ name: 'Recovered' }],
                    },
                    count: 1,
                });
            await service.initialize();
            await service.refresh();
            expect(rows.get('url')?.sourceSyncPending).toBe(true);
            expect(rows.get('url')?.count).toBe(0);
            await service.refresh();
            expect(rows.get('url')?.sourceSyncPending).toBeUndefined();
            expect(rows.get('url')?.playlist.items[0].name).toBe('Recovered');
            await service.refresh();
            expect(fetchPlaylistDefinition).toHaveBeenCalledTimes(2);
            expect(
                request.mock.calls
                    .filter(([command]) => command.operation === 'list')
                    .at(-1)?.[0].revision
            ).toBe(revision);
        }
    );

    it.each([null, '1'])(
        'releases startup while a URL provider is pending (cache receipt %s)',
        async (initialized) => {
            receipt = initialized;
            rows.set('a', applySourceDefinition(source));
            inventory = [
                source,
                {
                    id: 'slow',
                    title: 'Slow source',
                    kind: 'm3u-url',
                    url: 'https://slow.test/list.m3u',
                },
            ];
            let release!: (value: unknown) => void;
            let started!: () => void;
            const downloading = new Promise((resolve) => {
                release = resolve;
            });
            const providerStarted = new Promise<void>((resolve) => {
                started = resolve;
            });
            fetchPlaylistDefinition.mockImplementation(() => {
                started();
                return downloading;
            });
            let complete = false;
            const startup = service.initialize().then(() => {
                complete = true;
            });
            await providerStarted;
            const blocked = !complete;
            const released = finish.mock.calls.length > 0;
            release({ playlist: { items: [] }, count: 0 });
            await startup;
            await service.refresh();
            expect(blocked).toBe(false);
            expect(released).toBe(initialized === '1');
            expect(finish).toHaveBeenCalled();
            expect(service.state()).toBe('connected');
        }
    );

    describe('category support after a cold offline start', () => {
        const target = {
            sourceId: 'a',
            provider: 'xtream',
            section: 'movie',
        } as const;

        let restart: ReturnType<typeof Injector.create> | undefined;
        afterEach(() => restart?.destroy());

        async function restartOffline() {
            restart = Injector.create({
                parent: TestBed.inject(Injector),
                providers: [SourceSyncService, CategorySelectionService],
            });
            const next = restart.get(SourceSyncService);
            const client = restart.get(CategorySelectionService);
            request.mockResolvedValueOnce({ status: 503 });
            await next.initialize();
            await next.refresh();
            expect(next.lastSync()).toBeNull();
            expect(next.state()).toBe('offline');
            expect(next.hasCachedLibrary).toBe(true);
            return client;
        }

        beforeEach(async () => {
            inventory = [source];
            await service.initialize();
            await service.refresh();
        });

        it('allows only local category reads after a successful legacy inventory', async () => {
            const client = await restartOffline();
            expect(client.mayRequireSelection(target.sourceId)).toBe(false);
            expect(client.supports(target.sourceId)).toBe(false);
            await expect(client.read(target)).resolves.toBeUndefined();
        });

        it('withdraws the local fallback as soon as the server adds selection, even if its list fails', async () => {
            request
                .mockResolvedValueOnce({
                    status: 200,
                    body: {
                        ...instance,
                        capabilities: ['sources-v1', 'category-selection-v1'],
                    },
                })
                .mockResolvedValueOnce({ status: 503 });
            await service.refresh();
            await expect(
                (await restartOffline()).read(target)
            ).rejects.toThrow();
        });

        it('keeps linked visibility blocked after a successful upgrade and a cold restart', async () => {
            request.mockResolvedValueOnce({
                status: 200,
                body: {
                    ...instance,
                    capabilities: ['sources-v1', 'category-selection-v1'],
                },
            });
            await service.refresh();
            expect(service.state()).toBe('connected');
            const client = await restartOffline();
            expect(client.mayRequireSelection(target.sourceId)).toBe(true);
            await expect(client.read(target)).rejects.toThrow(
                'support unknown'
            );
        });

        it.each([401, 403, 409])(
            'forgets the legacy capability after refusal %i',
            async (status) => {
                rejectSourceInstance(status);
                (sourceConnection as jest.Mock).mockReturnValue({
                    ...service.connection,
                });
                await expect(
                    (await restartOffline()).read(target)
                ).rejects.toThrow();
            }
        );

        it.each([
            { instanceId: 'other' },
            { apiUrl: 'https://replacement.test/api' },
        ])(
            'never gives a different connection the original fallback %j',
            async (change) => {
                (sourceConnection as jest.Mock).mockReturnValue({
                    ...service.connection,
                    ...change,
                });
                await expect(
                    (await restartOffline()).read(target)
                ).rejects.toThrow();
            }
        );
    });

    it('preserves a completed cache offline and rejects source writes until reconnecting', async () => {
        receipt = '1';
        rows.set('a', applySourceDefinition(source));
        request.mockResolvedValueOnce({ status: 503 });
        await service.initialize();
        await service.refresh();
        expect(service.state()).toBe('offline');
        expect(service.errorKey()).toBe('SOURCE_SYNC.OFFLINE');
        expect(service.hasCachedLibrary).toBe(true);
        await expect(store.dbGetAppPlaylists()).resolves.toHaveLength(1);
        const calls = request.mock.calls.length;
        await expect(
            store.dbUpsertAppPlaylist({
                ...rows.get('a')!,
                title: 'Offline edit',
            })
        ).rejects.toThrow('SOURCE_SYNC.OFFLINE');
        expect(request).toHaveBeenCalledTimes(calls);
        expect(rows.get('a')?.title).toBe('NAS source');
        inventory = [source];
        await service.refresh();
        expect(service.state()).toBe('connected');
        expect(service.errorKey()).toBeNull();
    });

    it('reports an outage immediately when a source write detects it first', async () => {
        await service.initialize();
        await service.refresh();
        request.mockRejectedValueOnce(new Error('SOURCE_SYNC.OFFLINE'));

        await expect(
            store.dbUpsertAppPlaylist(applySourceDefinition(source))
        ).rejects.toThrow('SOURCE_SYNC.OFFLINE');
        expect(service.state()).toBe('offline');
        expect(service.errorKey()).toBe('SOURCE_SYNC.OFFLINE');
        expect(service.hasCachedLibrary).toBe(true);
    });

    it('revokes browser credentials immediately after a mutation detects a replacement instance', async () => {
        const original = window.electron;
        const connection = {
            apiUrl: 'https://nas.test/api',
            instanceId: 'nas',
        };
        try {
            Reflect.deleteProperty(window, 'electron');
            saveBrowserSourceConnection(connection, 'synthetic-token');
            await prepareSourceConnection();
            inventory = [source];
            await service.initialize();
            await service.refresh();
            const proxy = `${connection.apiUrl}/xtream`;
            expect(sourceAuthorization(proxy)).toEqual({
                Authorization: 'Bearer synthetic-token',
            });
            request.mockResolvedValueOnce({
                status: 409,
                body: { code: 'instance_changed' },
            });
            await expect(
                store.dbUpsertAppPlaylist({
                    ...rows.get('a')!,
                    title: 'Edited',
                })
            ).rejects.toThrow('SOURCE_SYNC.INSTANCE_CHANGED');
            expect(sourceAuthorization(proxy)).toEqual({});
            expect(() => assertSourceRequestAllowed(proxy)).toThrow(
                'SOURCE_SYNC.INSTANCE_CHANGED'
            );
            expect(service.errorKey()).toBe('SOURCE_SYNC.INSTANCE_CHANGED');
        } finally {
            window.electron = original;
            localStorage.clear();
            sessionStorage.clear();
        }
    });

    it('reports a stale edit and retains the accepted local projection', async () => {
        inventory = [source];
        await service.initialize();
        await service.refresh();
        await expect(
            store.dbUpsertAppPlaylist({
                ...rows.get('a')!,
                title: 'Stale edit',
            })
        ).rejects.toThrow('SOURCE_SYNC.CONFLICT');
        expect(service.state()).toBe('conflict');
        expect(notify).toHaveBeenCalledWith(
            'SOURCE_SYNC.CONFLICT',
            'CLOSE',
            ERROR_TOAST
        );
        expect(rows.get('a')?.title).toBe('NAS source');
    });
    it('publishes accepted metadata even when its saved revision makes the next inventory projection unnecessary', async () => {
        inventory = [source];
        const changed = jest.fn();
        service.changes.subscribe(changed);
        await service.initialize();
        await service.refresh();
        const implementation = request.getMockImplementation()!;
        request.mockImplementation(async (command: SourceServerRequest) => {
            if (command.operation === 'update') {
                inventory = [command.source!];
                revision = '"accepted"';
                return { status: 200, body: command.source, etag: revision };
            }
            return implementation(command);
        });
        await store.dbUpsertAppPlaylist({
            ...rows.get('a')!,
            title: 'Updated here',
        });
        await service.refresh();
        expect(rows.get('a')?.sourceSyncBase?.title).toBe('Updated here');
        expect(changed).toHaveBeenCalledTimes(2);
    });

    it('lists the accepted sources without connection details, unchanged by a 304 and renamed by a new inventory', async () => {
        inventory = [
            source,
            {
                id: 'stalker',
                title: 'Synthetic portal',
                kind: 'stalker',
                portalUrl: 'https://portal.test/c',
                macAddress: '00:1A:79:00:00:01',
            },
            {
                id: 'list',
                title: 'Synthetic list',
                kind: 'm3u-text',
                rawM3u: '#EXTM3U',
            },
        ];
        expect(service.inventory).toBeNull();
        await service.initialize();
        await service.refresh();
        const accepted = [
            { id: 'a', title: 'NAS source', portal: true },
            { id: 'stalker', title: 'Synthetic portal', portal: true },
            { id: 'list', title: 'Synthetic list', portal: false },
        ];
        expect(service.inventory).toEqual(accepted);
        await service.refresh();
        expect(service.inventory).toEqual(accepted);
        inventory = [{ ...source, title: 'Renamed elsewhere' }];
        revision = '"inventory-2"';
        await service.refresh();
        expect(service.inventory).toEqual([
            { id: 'a', title: 'Renamed elsewhere', portal: true },
        ]);
    });

    it('has no source list on an offline start, although the cached library is readable', async () => {
        receipt = '1';
        rows.set('a', applySourceDefinition(source));
        request.mockResolvedValueOnce({ status: 503 });
        await service.initialize();
        await service.refresh();
        expect(service.hasCachedLibrary).toBe(true);
        expect(service.inventory).toBeNull();
        inventory = [source];
        await service.refresh();
        expect(service.inventory).toHaveLength(1);
    });

    it('withholds the source list from an accepted create or delete until the next inventory', async () => {
        inventory = [source];
        await service.initialize();
        await service.refresh();
        const implementation = request.getMockImplementation()!;
        let hold: Promise<void> | undefined;
        request.mockImplementation(async (command: SourceServerRequest) => {
            if (command.operation === 'instance') await hold;
            if (command.operation === 'create') {
                inventory = [...inventory, command.source!];
                revision = '"created"';
                return { status: 200, body: command.source, etag: revision };
            }
            if (command.operation === 'delete') {
                inventory = inventory.filter(({ id }) => id !== command.id);
                revision = '"deleted"';
                return { status: 204 };
            }
            return implementation(command);
        });
        const mutate = async (change: () => Promise<unknown>) => {
            let release!: () => void;
            hold = new Promise((resolve) => (release = resolve));
            await change();
            expect(service.inventory).toBeNull();
            release();
            await service.refresh();
        };
        await mutate(() =>
            store.dbUpsertAppPlaylist(
                applySourceDefinition({ ...source, id: 'created' })
            )
        );
        expect(service.inventory?.map(({ id }) => id)).toEqual([
            'a',
            'created',
        ]);
        await mutate(() => store.dbDeletePlaylist('a'));
        expect(service.inventory?.map(({ id }) => id)).toEqual(['created']);
    });

    it('notifies a sibling tab when another tab already changed or deleted the shared projection', async () => {
        inventory = [source];
        await service.initialize();
        await service.refresh();
        const firstStore = store;
        const sibling = TestBed.runInInjectionContext(
            () => new SourceSyncService()
        );
        const changed = jest.fn();
        sibling.changes.subscribe(changed);
        await sibling.initialize();
        await sibling.refresh();
        const initial = changed.mock.calls.length;
        const implementation = request.getMockImplementation()!;
        request.mockImplementation(async (command: SourceServerRequest) => {
            if (command.operation === 'update') {
                inventory = [command.source!];
                revision = '"renamed"';
                return { status: 200, body: command.source, etag: revision };
            }
            if (command.operation === 'delete') {
                inventory = [];
                revision = '"deleted"';
                return { status: 204 };
            }
            return implementation(command);
        });
        await firstStore.dbUpsertAppPlaylist({
            ...rows.get('a')!,
            title: 'Renamed elsewhere',
        });
        await service.refresh();
        await sibling.refresh();
        expect(changed).toHaveBeenCalledTimes(initial + 1);
        await firstStore.dbDeletePlaylist('a');
        await service.refresh();
        await sibling.refresh();
        expect(changed).toHaveBeenCalledTimes(initial + 2);
        expect([...sibling.sourceIds()]).toEqual([]);
        await sibling.refresh();
        expect(changed).toHaveBeenCalledTimes(initial + 2);
    });

    it('resolves browser discovery when an unrelated Electron global has no source bridge', async () => {
        const oldElectron = window.electron;
        const errors = jest
            .spyOn(console, 'error')
            .mockImplementation(() => undefined);
        const pending = {
            apiUrl: 'https://nas.test/api',
            instanceId: 'pending:https://nas.test/api',
        };
        try {
            window.electron = {} as typeof window.electron;
            localStorage.setItem(
                'iptvnator:source-server',
                JSON.stringify(pending)
            );
            (sourceConnection as jest.Mock).mockReturnValue(pending);
            const recovery = TestBed.runInInjectionContext(
                () => new SourceSyncService()
            );
            await recovery.initialize();
            await recovery.refresh();
            expect(
                JSON.parse(localStorage.getItem('iptvnator:source-server')!)
            ).toEqual({ ...pending, instanceId: 'nas' });
            expect(recovery.errorKey()).toBeNull();
        } finally {
            window.electron = oldElectron;
            localStorage.removeItem('iptvnator:source-server');
            errors.mockRestore();
        }
    });

    it('keeps the selected cache isolated when a different NAS database appears at the same URL', async () => {
        receipt = '1';
        rows.set('a', applySourceDefinition(source));
        request.mockImplementationOnce(async () => ({
            status: 200,
            body: { ...instance, instanceId: 'replacement' },
        }));
        await service.initialize();
        await service.refresh();
        expect(service.state()).toBe('offline');
        expect(service.errorKey()).toBe('SOURCE_SYNC.INSTANCE_CHANGED');
        expect(rows.size).toBe(1);
        expect(request).toHaveBeenCalledTimes(1);
    });
});
