import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { TranslateModule } from '@ngx-translate/core';
import {
    StalkerCatalogSyncService,
    type StalkerCatalogSyncSnapshot,
} from '@iptvnator/portal/stalker/data-access';
import { SettingsStore } from '@iptvnator/services';
import { WorkspaceShellRouteStateService } from './workspace-shell-route-state.service';
import { WorkspaceShellStalkerCatalogSyncService } from './workspace-shell-stalker-catalog-sync.service';

jest.mock('./portal-stores/stalker-catalog-sync-loader', () => ({
    StalkerCatalogSyncService: jest.requireMock(
        '@iptvnator/portal/stalker/data-access'
    ).StalkerCatalogSyncService,
}));
jest.mock('@iptvnator/portal/stalker/data-access', () => ({
    StalkerCatalogSyncService: class {},
}));

const settle = async () => {
    for (let i = 0; i < 10; i++) {
        TestBed.tick();
        await Promise.resolve();
    }
};

describe('WorkspaceShellStalkerCatalogSyncService', () => {
    const stalkerCatalogLab = signal(true);
    const context = signal({ provider: 'stalker', playlistId: 'portal-1' });
    const activePlaylist = signal<Record<string, unknown> | null>({
        _id: 'portal-1',
        title: 'Demo Portal',
    });
    const snapshots = signal<Record<string, StalkerCatalogSyncSnapshot>>({});
    const playlists = signal<Record<string, unknown>[]>([]);
    const router = { navigate: jest.fn() };
    const sync = {
        all: snapshots,
        snapshot: (id: string) => snapshots()[id] ?? null,
        open: jest.fn(async (playlist: { _id: string }) => {
            snapshots.update((all) => ({
                [playlist._id]: { types: [], activeType: null },
                ...all,
            }));
        }),
        start: jest.fn(),
        stop: jest.fn(),
        remove: jest.fn(),
        stopAll: jest.fn(),
    };
    let service: WorkspaceShellStalkerCatalogSyncService;

    function create(): void {
        TestBed.configureTestingModule({
            imports: [TranslateModule.forRoot()],
            providers: [
                WorkspaceShellStalkerCatalogSyncService,
                { provide: SettingsStore, useValue: { stalkerCatalogLab } },
                { provide: StalkerCatalogSyncService, useValue: sync },
                {
                    provide: WorkspaceShellRouteStateService,
                    useValue: {
                        currentContext: context,
                        activePlaylist,
                        playlists,
                    },
                },
                { provide: Router, useValue: router },
            ],
        });
        service = TestBed.inject(WorkspaceShellStalkerCatalogSyncService);
    }

    beforeEach(() => {
        stalkerCatalogLab.set(true);
        context.set({ provider: 'stalker', playlistId: 'portal-1' });
        activePlaylist.set({ _id: 'portal-1', title: 'Demo Portal' });
        snapshots.set({});
        playlists.set([
            { _id: 'portal-1', title: 'Demo Portal' },
            { _id: 'portal-2', title: 'Second Portal' },
        ]);
        jest.clearAllMocks();
        (window as unknown as { electron: unknown }).electron = {
            dbSaveStalkerCatalogPage: jest.fn(),
        };
    });

    afterEach(() => {
        delete (window as unknown as { electron?: unknown }).electron;
    });

    it('offers the local copy on a Stalker source once its state is read', async () => {
        create();
        expect(service.view()).toBeNull();

        await settle();

        expect(sync.open).toHaveBeenCalledWith(
            expect.objectContaining({ _id: 'portal-1' }),
            expect.any(Function)
        );
        expect(service.view()).toMatchObject({
            state: 'idle',
            title: 'Demo Portal',
            rows: [],
        });
    });

    it.each([
        ['the setting is off', () => stalkerCatalogLab.set(false)],
        [
            'the source is not Stalker',
            () => context.set({ provider: 'xtreams', playlistId: 'portal-1' }),
        ],
        [
            'the playlist of the route is not loaded yet',
            () => activePlaylist.set({ _id: 'portal-2' }),
        ],
        [
            'the build has no database bridge',
            () => delete (window as unknown as { electron?: unknown }).electron,
        ],
    ])('stays hidden and loads nothing when %s', async (_name, arrange) => {
        arrange();
        create();
        await settle();

        expect(sync.open).not.toHaveBeenCalled();
        expect(service.view()).toBeNull();
        service.runAction();
        expect(sync.start).not.toHaveBeenCalled();
    });

    it('starts, stops and removes through the panel actions', async () => {
        create();
        await settle();

        service.runAction();
        expect(sync.start).toHaveBeenCalledWith(
            expect.objectContaining({ _id: 'portal-1' })
        );

        snapshots.set({
            'portal-1': {
                activeType: 'vod',
                types: [
                    {
                        type: 'vod',
                        status: 'running',
                        run: 1,
                        nextPage: 2,
                        total: 100,
                        loaded: 20,
                        stored: 20,
                        completedAt: null,
                    },
                ],
            },
        });
        expect(service.view()?.percent).toBe(20);
        service.runAction('primary');
        expect(sync.stop).toHaveBeenCalledWith('portal-1');

        service.runAction('secondary');
        expect(sync.remove).toHaveBeenCalledWith('portal-1');
    });

    it('stops every crawl when the experiment is switched off', async () => {
        create();
        await settle();
        expect(sync.stopAll).not.toHaveBeenCalled();

        stalkerCatalogLab.set(false);
        await settle();

        expect(sync.stopAll).toHaveBeenCalledTimes(1);
        expect(service.view()).toBeNull();
    });

    it('lets a pending open resume nothing once the experiment is off', async () => {
        create();
        await settle();
        const mayResume = (
            sync.open.mock.calls[0] as unknown[]
        )[1] as () => boolean;
        expect(mayResume()).toBe(true);

        stalkerCatalogLab.set(false);

        expect(mayResume()).toBe(false);
    });

    it('formats the time of the last pass in the app language', async () => {
        snapshots.set({
            'portal-1': {
                activeType: null,
                types: [
                    {
                        type: 'vod',
                        status: 'complete',
                        run: 1,
                        nextPage: 1,
                        total: 1200,
                        loaded: 1200,
                        stored: 1200,
                        completedAt: '2026-01-02T10:00:00.000Z',
                    },
                ],
            },
        });
        create();
        await settle();

        const view = service.view();
        expect(view?.rows[0].detail).toBe('1,200');
        expect(view?.actionLabel).toBe('HOME.PLAYLISTS.REFRESH');
    });

    describe('copies of sources that are not on screen', () => {
        const copy = (
            status: 'running' | 'queued' | 'complete' | 'stopped' | 'refused',
            activeType: 'vod' | null = null
        ): StalkerCatalogSyncSnapshot => ({
            activeType,
            types: [
                {
                    type: 'vod',
                    status,
                    run: 1,
                    nextPage: 2,
                    total: 100,
                    loaded: 40,
                    stored: 40,
                    completedAt: null,
                },
            ],
        });
        const leave = () => {
            context.set({ provider: 'xtreams', playlistId: 'other' });
            activePlaylist.set(null);
        };

        it('lists a copy that keeps running after its source was left', async () => {
            create();
            await settle();
            snapshots.set({ 'portal-1': copy('running', 'vod') });
            // On its own source the panel above already shows it.
            expect(service.backgroundJobs()).toEqual([]);

            leave();
            await settle();

            expect(service.view()).toBeNull();
            expect(service.backgroundJobs()).toEqual([
                expect.objectContaining({
                    id: 'portal-1',
                    title: 'Demo Portal',
                    state: 'running',
                    percent: 40,
                }),
            ]);
        });

        it('lists the waiting copy of another source beside the open one', async () => {
            create();
            await settle();
            snapshots.set({
                'portal-1': copy('running', 'vod'),
                'portal-2': copy('queued'),
                // A source that was deleted has no line.
                'portal-gone': copy('queued'),
            });

            expect(service.backgroundJobs()).toEqual([
                expect.objectContaining({
                    id: 'portal-2',
                    state: 'queued',
                    detail: expect.stringContaining('CATALOG_SYNC_WAITING_FOR'),
                }),
            ]);
        });

        it('keeps an ended copy until the panel has been closed', async () => {
            create();
            await settle();
            snapshots.set({ 'portal-1': copy('running', 'vod') });
            leave();
            await settle();

            snapshots.set({ 'portal-1': copy('complete') });
            await settle();
            expect(service.backgroundJobs()).toEqual([
                expect.objectContaining({ id: 'portal-1', state: 'done' }),
            ]);

            service.runAction('seen');
            expect(service.backgroundJobs()).toEqual([]);
        });

        it('reports a refusal but not a copy the user stopped', async () => {
            create();
            await settle();
            snapshots.set({
                'portal-1': copy('running', 'vod'),
                'portal-2': copy('queued'),
            });
            leave();
            await settle();

            snapshots.set({
                'portal-1': copy('refused'),
                'portal-2': copy('stopped'),
            });
            await settle();

            expect(service.backgroundJobs()).toEqual([
                expect.objectContaining({ id: 'portal-1', state: 'trouble' }),
            ]);
        });

        it('forgets an ending once its source is opened', async () => {
            create();
            await settle();
            snapshots.set({ 'portal-1': copy('running', 'vod') });
            leave();
            await settle();
            snapshots.set({ 'portal-1': copy('complete') });
            await settle();

            context.set({ provider: 'stalker', playlistId: 'portal-1' });
            activePlaylist.set({ _id: 'portal-1', title: 'Demo Portal' });
            await settle();
            leave();
            await settle();

            expect(service.backgroundJobs()).toEqual([]);
        });

        it('shows nothing while the experiment is off', async () => {
            create();
            await settle();
            snapshots.set({ 'portal-2': copy('running', 'vod') });
            expect(service.backgroundJobs()).toHaveLength(1);

            stalkerCatalogLab.set(false);
            expect(service.backgroundJobs()).toEqual([]);
        });

        it('stops one copy or all, and opens a source', async () => {
            create();
            await settle();

            service.runAction({ job: 'portal-2', do: 'stop' });
            expect(sync.stop).toHaveBeenCalledWith('portal-2');
            expect(sync.start).not.toHaveBeenCalled();

            service.runAction('stop-all');
            expect(sync.stopAll).toHaveBeenCalledTimes(1);

            service.runAction({ job: 'portal-2', do: 'open' });
            expect(router.navigate).toHaveBeenCalledWith([
                '/workspace',
                'stalker',
                'portal-2',
            ]);
        });
    });
});
