import { EPG_RUNTIME_BACKEND } from './epg-runtime-backend.token';
import { EpgPreferencesService } from './epg-preferences.service';
import { Injector } from '@angular/core';
import { firstValueFrom, of, Subject, throwError } from 'rxjs';
import { EpgSourceSettingsService } from './epg-source-settings.service';
import { PlaylistsService } from './playlists.service';

describe('EPG source settings synchronization', () => {
    const original = window.electron;
    afterEach(() => {
        window.electron = original;
    });

    it('still updates the native scheduler after a different backend reconciles a saved opt-out', async () => {
        const setEpgEnabled = jest.fn().mockResolvedValue(undefined);
        window.electron = { setEpgEnabled } as unknown as typeof window.electron;
        const backend = {
            reconcileEpgSources: jest.fn().mockResolvedValue({ success: true }),
        };
        const injector = Injector.create({
            providers: [
                EpgPreferencesService,
                EpgSourceSettingsService,
                { provide: EPG_RUNTIME_BACKEND, useValue: () => backend },
                { provide: PlaylistsService, useValue: { getAllPlaylists: () => of([]) } },
            ],
        });
        await injector.get(EpgSourceSettingsService).synchronize([], false);
        await injector.get(EpgPreferencesService).apply(false);
        expect(backend.reconcileEpgSources).toHaveBeenCalledWith([], false);
        expect(setEpgEnabled).toHaveBeenCalledWith(false);
        injector.destroy();
    });

    it('retries the saved sources when the backend disappears during playlist inventory', async () => {
        const inventory = new Subject<never[]>();
        const getAllPlaylists = jest.fn().mockReturnValueOnce(inventory).mockReturnValue(of([]));
        const stale = jest.fn();
        let backend: { reconcileEpgSources: jest.Mock } | undefined = {
            reconcileEpgSources: stale,
        };
        const injector = Injector.create({
            providers: [
                EpgPreferencesService,
                EpgSourceSettingsService,
                { provide: EPG_RUNTIME_BACKEND, useValue: () => backend },
                { provide: PlaylistsService, useValue: { getAllPlaylists } },
            ],
        });
        const sources = injector.get(EpgSourceSettingsService);
        const first = sources.synchronize([' guide ']);
        backend = undefined;
        inventory.next([]);
        await expect(first).rejects.toThrow('Failed to reconcile EPG sources');
        expect(stale).not.toHaveBeenCalled();

        const reconcileEpgSources = jest.fn().mockResolvedValue({ success: true });
        backend = { reconcileEpgSources };
        await sources.retryFailedReconciliation();
        expect(reconcileEpgSources).toHaveBeenCalledWith(['guide']);
        injector.destroy();
    });

    it('uses the selected backend when queued inventory work executes', async () => {
        const desktop = jest.fn();
        window.electron = { reconcileEpgSources: desktop } as unknown as typeof window.electron;
        const inventory = new Subject<never[]>();
        const stale = jest.fn();
        let backend = { reconcileEpgSources: stale };
        const injector = Injector.create({
            providers: [
                EpgPreferencesService,
                EpgSourceSettingsService,
                { provide: EPG_RUNTIME_BACKEND, useValue: () => backend },
                { provide: PlaylistsService, useValue: { getAllPlaylists: () => inventory } },
            ],
        });
        const sync = injector.get(EpgSourceSettingsService).synchronize([' guide ', 'guide'], false);
        const reconcileEpgSources = jest.fn().mockResolvedValue({ success: true });
        backend = { reconcileEpgSources };
        inventory.next([]);
        await sync;
        expect(reconcileEpgSources).toHaveBeenCalledWith(['guide'], false);
        expect(stale).not.toHaveBeenCalled();
        expect(desktop).not.toHaveBeenCalled();
        injector.destroy();
    });

    it('waits for playlist migration, normalizes URLs and invalidates pending lookups after success', async () => {
        const playlists = new Subject<never[]>();
        const reconcileEpgSources = jest
            .fn()
            .mockResolvedValue({ success: true });
        window.electron = {
            reconcileEpgSources,
        } as unknown as typeof window.electron;
        const injector = Injector.create({
            providers: [
                EpgPreferencesService,
                EpgSourceSettingsService,
                { provide: EPG_RUNTIME_BACKEND, useValue: () => window.electron },
                {
                    provide: PlaylistsService,
                    useValue: { getAllPlaylists: () => playlists },
                },
            ],
        });
        const service = injector.get(EpgSourceSettingsService);
        const pending = new Subject<string>();
        const observer = jest.fn();
        const lookup = pending.pipe(service.guard());
        lookup.subscribe(observer);
        const synchronization = service.synchronize([' a ', '', 'a']);
        expect(reconcileEpgSources).not.toHaveBeenCalled();
        pending.next('response during playlist migration');
        expect(observer).not.toHaveBeenCalled();
        playlists.next([]);
        await synchronization;
        pending.next('old programme');
        // Subscribing to a pre-deletion request later also cannot revive it.
        lookup.subscribe(observer);
        pending.next('late programme');
        expect(observer).not.toHaveBeenCalled();
        expect(service.revision()).toBe(2);
        expect(reconcileEpgSources).toHaveBeenCalledWith(['a']);
        expect(await firstValueFrom(of('new').pipe(service.guard()))).toBe(
            'new'
        );
    });

    it('resumes only fetch-eligible sources without discarding ownership of historical local paths', async () => {
        const declaredLocal = '/tmp/playlist-declared-guide.xml';
        const manualLocal = '/tmp/user-selected-guide.xml';
        const globalLocal = '/tmp/settings-guide.xml';
        const remote = 'https://example.com/guide.xml';
        window.electron = {
            reconcileEpgSources: jest.fn().mockResolvedValue({ success: true }),
        } as unknown as typeof window.electron;
        const injector = Injector.create({
            providers: [
                EpgPreferencesService,
                EpgSourceSettingsService,
                { provide: EPG_RUNTIME_BACKEND, useValue: () => window.electron },
                {
                    provide: PlaylistsService,
                    useValue: {
                        getAllPlaylists: () =>
                            of([
                                {
                                    epgUrls: [
                                        declaredLocal,
                                        manualLocal,
                                        remote,
                                    ],
                                    manualEpgUrls: [manualLocal],
                                },
                            ]),
                    },
                },
            ],
        });
        const service = injector.get(EpgSourceSettingsService);
        await service.synchronize([globalLocal]);

        expect(service.getFetchableSourceUrls()).toEqual([
            globalLocal,
            manualLocal,
            remote,
        ]);
        expect(service.retainCurrentSources([declaredLocal], 0)).toEqual([
            declaredLocal,
        ]);
    });

    it('restores a reused native worker during bootstrap without a separate enable command', async () => {
        let nativeEnabled = false;
        const setEpgEnabled = jest.fn().mockResolvedValue(undefined);
        const reconcileEpgSources = jest.fn(
            async (_urls: string[], enabled?: boolean) => {
                if (enabled !== undefined) nativeEnabled = enabled;
                return { success: true };
            }
        );
        window.electron = {
            reconcileEpgSources,
            setEpgEnabled,
        } as unknown as typeof window.electron;
        const injector = Injector.create({
            providers: [
                EpgPreferencesService,
                EpgSourceSettingsService,
                { provide: EPG_RUNTIME_BACKEND, useValue: () => window.electron },
                {
                    provide: PlaylistsService,
                    useValue: { getAllPlaylists: () => of([]) },
                },
            ],
        });
        const preferences = injector.get(EpgPreferencesService);
        preferences.beginLoad();
        await injector.get(EpgSourceSettingsService).synchronize([], true);
        await preferences.apply(true);
        expect(nativeEnabled).toBe(true);
        expect(reconcileEpgSources).toHaveBeenCalledWith([], true);
        expect(setEpgEnabled).not.toHaveBeenCalled();
    });

    it('invalidates possibly partially deleted data and reports reconciliation failure', async () => {
        window.electron = {
            reconcileEpgSources: jest.fn().mockRejectedValue(new Error('disk')),
        } as unknown as typeof window.electron;
        const injector = Injector.create({
            providers: [
                EpgPreferencesService,
                EpgSourceSettingsService,
                { provide: EPG_RUNTIME_BACKEND, useValue: () => window.electron },
                {
                    provide: PlaylistsService,
                    useValue: { getAllPlaylists: () => of([]) },
                },
            ],
        });
        const service = injector.get(EpgSourceSettingsService);
        await expect(service.synchronize(['current'])).rejects.toThrow(
            'Failed to reconcile EPG sources'
        );
        expect(service.revision()).toBe(2);
        expect(service.retainCurrentSources(['current', 'removed'], 0)).toEqual(
            ['current']
        );
    });

    it('serializes overlapping saves and waits for the latest committed source set', async () => {
        let finishFirst!: (result: { success: boolean }) => void;
        const reconcileEpgSources = jest
            .fn()
            .mockImplementationOnce(
                () =>
                    new Promise((resolve) => {
                        finishFirst = resolve;
                    })
            )
            .mockResolvedValue({ success: true });
        window.electron = {
            reconcileEpgSources,
        } as unknown as typeof window.electron;
        const injector = Injector.create({
            providers: [
                EpgPreferencesService,
                EpgSourceSettingsService,
                { provide: EPG_RUNTIME_BACKEND, useValue: () => window.electron },
                {
                    provide: PlaylistsService,
                    useValue: { getAllPlaylists: () => of([]) },
                },
            ],
        });
        const service = injector.get(EpgSourceSettingsService);
        const first = service.synchronize(['a']);
        const second = service.synchronize(['b']);
        const waiter = service.waitForReconciliation();
        await Promise.resolve();
        expect(reconcileEpgSources).toHaveBeenCalledTimes(1);
        finishFirst({ success: true });
        await Promise.all([first, second, waiter]);
        expect(reconcileEpgSources.mock.calls.map(([urls]) => urls)).toEqual([
            ['a'],
            ['b'],
        ]);
        expect(service.retainCurrentSources(['a', 'b'], 0)).toEqual(['b']);
    });
    it('retries failed inventory ownership before pruning, using the committed URLs', async () => {
        const getAllPlaylists = jest
            .fn()
            .mockReturnValue(throwError(() => new Error('disk')));
        const reconcileEpgSources = jest
            .fn()
            .mockResolvedValue({ success: true });
        window.electron = {
            reconcileEpgSources,
        } as unknown as typeof window.electron;
        const injector = Injector.create({
            providers: [
                EpgPreferencesService,
                EpgSourceSettingsService,
                { provide: EPG_RUNTIME_BACKEND, useValue: () => window.electron },
                { provide: PlaylistsService, useValue: { getAllPlaylists } },
            ],
        });
        const service = injector.get(EpgSourceSettingsService);
        // No known committed settings means no permission to prune defaults.
        await service.retryFailedReconciliation();
        expect(getAllPlaylists).not.toHaveBeenCalled();
        await expect(
            service.synchronize([' current ', 'current'])
        ).rejects.toThrow();
        expect(reconcileEpgSources).not.toHaveBeenCalled();
        getAllPlaylists.mockReturnValue(of([]));
        await service.retryFailedReconciliation();
        expect(reconcileEpgSources).toHaveBeenCalledWith(['current']);
        await service.retryFailedReconciliation();
        expect(reconcileEpgSources).toHaveBeenCalledTimes(1);
    });

    it('waits for a newer committed synchronization without replaying an older failed set', async () => {
        let finish!: (result: { success: boolean }) => void;
        const reconcileEpgSources = jest
            .fn()
            .mockResolvedValueOnce({ success: false })
            .mockImplementationOnce(
                () =>
                    new Promise((resolve) => {
                        finish = resolve;
                    })
            );
        window.electron = {
            reconcileEpgSources,
        } as unknown as typeof window.electron;
        const injector = Injector.create({
            providers: [
                EpgPreferencesService,
                EpgSourceSettingsService,
                { provide: EPG_RUNTIME_BACKEND, useValue: () => window.electron },
                {
                    provide: PlaylistsService,
                    useValue: { getAllPlaylists: () => of([]) },
                },
            ],
        });
        const service = injector.get(EpgSourceSettingsService);
        await expect(service.synchronize(['old'])).rejects.toThrow();
        const recovery = service.retryFailedReconciliation();
        const latest = service.synchronize(['new']);
        await Promise.resolve();
        finish({ success: true });
        await Promise.all([latest, recovery]);
        expect(reconcileEpgSources.mock.calls).toEqual([[['old']], [['new']]]);
        expect(service.retainCurrentSources(['old', 'new'], 0)).toEqual([
            'new',
        ]);
    });
});
