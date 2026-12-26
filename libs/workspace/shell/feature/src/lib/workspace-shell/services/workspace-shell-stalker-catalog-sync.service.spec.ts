import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { TranslateModule } from '@ngx-translate/core';
import {
    StalkerCatalogChecksService,
    StalkerCatalogSyncService,
    type StalkerCatalogCheckRecord,
    type StalkerCatalogSyncSnapshot,
} from '@iptvnator/portal/stalker/data-access';
import { StalkerStore } from '@iptvnator/portal/stalker/data-access/store';
import { SettingsStore } from '@iptvnator/services';
import { WorkspaceShellRouteStateService } from './workspace-shell-route-state.service';
import { WorkspaceShellStalkerCatalogSyncService } from './workspace-shell-stalker-catalog-sync.service';

const runDue = jest.fn<Promise<void>, unknown[]>(async () => undefined);
jest.mock('./portal-stores/stalker-catalog-sync-loader', () => ({
    ...jest.requireMock('@iptvnator/portal/stalker/data-access'),
    ...jest.requireMock('@iptvnator/portal/stalker/data-access/store'),
    runDueStalkerCatalogChecks: (...args: unknown[]) => runDue(...args),
    // Hidden category 9 of the movies; no lock.
    resolveStalkerWithheldCategoryIds: (
        _lock: unknown,
        _id: string,
        type: string
    ) => new Set(type === 'vod' ? ['9'] : []),
}));
jest.mock('@iptvnator/portal/stalker/data-access', () => ({
    StalkerCatalogSyncService: class {},
    StalkerCatalogChecksService: class {},
}));
jest.mock('@iptvnator/portal/stalker/data-access/store', () => ({
    StalkerStore: class {},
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
    const router = { navigate: jest.fn().mockResolvedValue(true) };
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
    const records = signal<Record<string, StalkerCatalogCheckRecord>>({});
    const checking = signal<string[]>([]);
    const checks = {
        all: records,
        checking,
        record: (id: string) => records()[id] ?? { intervalDays: 0 },
        setInterval: jest.fn(),
        markSeen: jest.fn(),
        dismiss: jest.fn(),
    };
    const setContentSortMode = jest.fn();
    const reloadContent = jest.fn();
    let service: WorkspaceShellStalkerCatalogSyncService;

    function create(): void {
        TestBed.configureTestingModule({
            imports: [TranslateModule.forRoot()],
            providers: [
                WorkspaceShellStalkerCatalogSyncService,
                { provide: SettingsStore, useValue: { stalkerCatalogLab } },
                { provide: StalkerCatalogSyncService, useValue: sync },
                { provide: StalkerCatalogChecksService, useValue: checks },
                {
                    provide: StalkerStore,
                    useValue: { setContentSortMode, reloadContent },
                },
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
        records.set({});
        checking.set([]);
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
        expect(view?.actionLabel).toBe(
            'WORKSPACE.SHELL.CATALOG_SYNC_CHECK_NOW'
        );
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

    describe('checks of a finished copy', () => {
        const finished = (
            status: 'complete' | 'running' | 'failed' = 'complete'
        ): StalkerCatalogSyncSnapshot => ({
            activeType: status === 'running' ? 'vod' : null,
            types: (['vod', 'series'] as const).map((type) => ({
                type,
                status: type === 'vod' ? status : 'complete',
                run: 2,
                nextPage: 1,
                total: 100,
                // A pass that failed at once has loaded nothing itself.
                loaded: type === 'vod' && status === 'failed' ? 0 : 100,
                stored: 100,
                completedAt: '2026-01-02T10:00:00.000Z',
            })),
        });
        const result = (
            change: Partial<NonNullable<StalkerCatalogCheckRecord['last']>>
        ): StalkerCatalogCheckRecord => ({
            intervalDays: 1,
            last: {
                at: '2026-01-03T10:00:00.000Z',
                outcome: 'complete',
                added: {},
                scheduled: true,
                seen: false,
                ...change,
            },
        });

        it('offers the schedule and reports what the last check added', async () => {
            snapshots.set({ 'portal-1': finished() });
            records.set({
                'portal-1': result({ added: { vod: 14, series: 2 } }),
            });
            create();
            await settle();

            const view = service.view();
            expect(view).toMatchObject({
                state: 'done',
                result: {
                    tone: 'new',
                    text: 'WORKSPACE.SHELL.CATALOG_SYNC_NEW_TITLES',
                    actionLabel: 'WORKSPACE.SHELL.CATALOG_SYNC_SHOW_NEW',
                },
                schedule: { value: '1' },
                actionLabel: 'WORKSPACE.SHELL.CATALOG_SYNC_CHECK_NOW',
            });
            expect(view?.rows.map((row) => row.delta)).toEqual(['+14', '+2']);
            expect(view?.schedule?.options.map((o) => o.value)).toEqual([
                '0',
                '1',
                '3',
                '7',
            ]);
        });

        it('drops a closed report and its counts from the panel', async () => {
            snapshots.set({ 'portal-1': finished() });
            records.set({
                'portal-1': result({ added: { vod: 14 } }),
            });
            create();
            await settle();
            expect(service.view()?.result?.dismissLabel).toBe('CLOSE');

            service.runAction('dismiss-result');
            expect(checks.dismiss).toHaveBeenCalledWith('portal-1');

            records.set({
                'portal-1': result({
                    added: { vod: 14 },
                    seen: true,
                    dismissed: true,
                }),
            });
            await settle();
            const view = service.view();
            expect(view?.result).toBeUndefined();
            expect(view?.state).toBe('idle');
            expect(view?.rows.map((row) => row.delta)).toEqual([
                undefined,
                undefined,
            ]);
        });

        it('says that nothing is new without asking for attention', async () => {
            snapshots.set({ 'portal-1': finished() });
            records.set({ 'portal-1': result({}) });
            create();
            await settle();

            expect(service.view()).toMatchObject({
                state: 'idle',
                result: {
                    tone: 'none',
                    text: 'WORKSPACE.SHELL.CATALOG_SYNC_NOTHING_NEW',
                },
            });
            expect(service.view()?.attention).toBeUndefined();
        });

        it('keeps the copy in view when a scheduled check failed', async () => {
            snapshots.set({ 'portal-1': finished('failed') });
            records.set({ 'portal-1': result({ outcome: 'failed' }) });
            create();
            await settle();

            const view = service.view();
            expect(view).toMatchObject({
                state: 'idle',
                attention: true,
                result: {
                    tone: 'trouble',
                    text: 'WORKSPACE.SHELL.CATALOG_SYNC_LOCAL_FAILED',
                    detail: 'WORKSPACE.SHELL.CATALOG_SYNC_COPY_KEPT',
                },
                actionLabel: 'WORKSPACE.SHELL.CATALOG_SYNC_CHECK_NOW',
            });
            expect(view?.rows.map((row) => row.detail)).toEqual(['100', '100']);
        });

        it('shows a running check without page counts', async () => {
            snapshots.set({ 'portal-1': finished('running') });
            checking.set(['portal-1']);
            create();
            await settle();

            expect(service.view()).toMatchObject({
                title: 'Demo Portal',
                status: 'WORKSPACE.SHELL.CATALOG_SYNC_CHECKING',
                percent: null,
                rows: [],
            });
        });

        it('saves the interval, marks a result seen and opens the new titles', async () => {
            snapshots.set({ 'portal-1': finished() });
            records.set({ 'portal-1': result({ added: { series: 3 } }) });
            create();
            await settle();

            service.runAction({ schedule: '7' });
            expect(checks.setInterval).toHaveBeenCalledWith('portal-1', 7);

            service.runAction('seen');
            expect(checks.markSeen).toHaveBeenCalledWith('portal-1');

            localStorage.setItem('stalker-category-sort-mode', 'name-asc');
            service.runAction('show-new');
            await settle();
            // The new titles lead only a list sorted by date.
            expect(setContentSortMode).toHaveBeenCalledWith('date-desc');
            expect(localStorage.getItem('stalker-category-sort-mode')).toBe(
                'date-desc'
            );
            expect(router.navigate).toHaveBeenCalledWith([
                '/workspace',
                'stalker',
                'portal-1',
                'series',
            ]);
            // The section may already be on screen: the list is read again
            // so it shows what the check stored.
            expect(reloadContent).toHaveBeenCalledTimes(1);
        });

        it('opens the "New" row of the section with more new titles', async () => {
            const snapshot = finished();
            snapshots.set({
                'portal-1': {
                    ...snapshot,
                    // Movies: 3 new, 2 of them in hidden category 9.
                    types: snapshot.types.map((state) => ({
                        ...state,
                        newCounts: (state.type === 'vod'
                            ? { '7': 1, '9': 2 }
                            : { '3': 1, '': 1 }) as Record<string, number>,
                    })),
                },
            });
            records.set({ 'portal-1': result({ added: { vod: 1 } }) });
            create();
            await settle();

            service.runAction('show-new');
            await settle();
            expect(router.navigate).toHaveBeenCalledWith([
                '/workspace',
                'stalker',
                'portal-1',
                'series',
                '@new',
            ]);
            expect(setContentSortMode).not.toHaveBeenCalled();
            // An open New list is read again as well.
            expect(reloadContent).toHaveBeenCalledTimes(1);
        });

        it('marks a background check only when it found something', async () => {
            snapshots.set({
                'portal-1': finished('running'),
                'portal-2': finished('running'),
            });
            create();
            await settle();
            context.set({ provider: 'xtreams', playlistId: 'other' });
            activePlaylist.set(null);
            await settle();

            records.set({
                'portal-1': result({ added: { vod: 5 } }),
                'portal-2': result({}),
            });
            snapshots.set({
                'portal-1': finished(),
                'portal-2': finished(),
            });
            await settle();

            expect(service.backgroundJobs()).toEqual([
                expect.objectContaining({
                    id: 'portal-1',
                    state: 'done',
                    detail: 'WORKSPACE.SHELL.CATALOG_SYNC_NEW_TITLES',
                }),
            ]);
        });

        it('looks for due checks after the app has settled, Stalker sources only', async () => {
            jest.useFakeTimers();
            try {
                playlists.set([
                    { _id: 'portal-1', macAddress: '00:1A:79:00:00:01' },
                    { _id: 'xtream-1' },
                ]);
                create();
                jest.advanceTimersByTime(60_000);
                for (let i = 0; i < 10; i++) {
                    await Promise.resolve();
                }

                expect(runDue).toHaveBeenCalledTimes(1);
                expect(runDue.mock.calls[0][2]).toEqual([
                    expect.objectContaining({ _id: 'portal-1' }),
                ]);
            } finally {
                jest.useRealTimers();
            }
        });

        it('looks for nothing while the experiment is off', async () => {
            jest.useFakeTimers();
            try {
                stalkerCatalogLab.set(false);
                create();
                jest.advanceTimersByTime(60_000);
                await Promise.resolve();

                expect(runDue).not.toHaveBeenCalled();
            } finally {
                jest.useRealTimers();
            }
        });
    });
});
