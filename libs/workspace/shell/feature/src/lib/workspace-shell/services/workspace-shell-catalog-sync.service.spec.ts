import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import type { CatalogSyncJob, CatalogSyncView } from '@iptvnator/ui/components';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access/store';
import { RuntimeCapabilitiesService } from '@iptvnator/services';
import { loadProvidedPortalStores } from './portal-stores/portal-stores.testing';
import {
    CATALOG_SYNC_DONE_FLASH_MS,
    WorkspaceShellCatalogSyncService,
} from './workspace-shell-catalog-sync.service';
import { WorkspaceShellHeaderService } from './workspace-shell-header.service';
import { WorkspaceShellRouteStateService } from './workspace-shell-route-state.service';
import { WorkspaceShellStalkerCatalogSyncService } from './workspace-shell-stalker-catalog-sync.service';
import { WorkspaceShellXtreamImportService } from './workspace-shell-xtream-import.service';

const SYNCING_VIEW: CatalogSyncView = {
    title: 'Syncing catalog',
    status: '',
    ariaLabel: 'Catalog sync: 10%',
    percent: 10,
    rows: [],
};

describe('WorkspaceShellCatalogSyncService', () => {
    const syncingView = signal<CatalogSyncView | null>(null);
    const refreshPreparation = signal<{ playlistId: string } | null>(null);
    const isContentInitialized = signal(true);
    const isContentBlocked = signal(false);
    const canRefreshPlaylist = signal(true);
    const isAwaitingRestoreImport = signal(false);
    const context = signal<{ provider: string; playlistId: string }>({
        provider: 'xtreams',
        playlistId: 'portal-1',
    });
    const defaultPlaylist: Record<string, unknown> = {
        _id: 'portal-1',
        title: 'Demo portal',
        updateDate: Date.UTC(2026, 0, 2, 10, 30),
        xtreamContentTypes: ['live', 'movie'],
    };
    const activePlaylist = signal(defaultPlaylist);
    const runtime = { supportsXtreamSqliteDataSource: true };
    const stalkerView = signal<CatalogSyncView | null>(null);
    const backgroundJobs = signal<readonly CatalogSyncJob[]>([]);
    const runStalkerAction = jest.fn();
    const cancelXtreamImport = jest.fn();
    const refreshCurrentPlaylist = jest.fn();
    let service: WorkspaceShellCatalogSyncService;

    function flush(ms = 0): void {
        TestBed.tick();
        jest.advanceTimersByTime(ms);
    }

    beforeEach(async () => {
        jest.useFakeTimers();
        syncingView.set(null);
        refreshPreparation.set(null);
        isContentInitialized.set(true);
        isContentBlocked.set(false);
        canRefreshPlaylist.set(true);
        isAwaitingRestoreImport.set(false);
        activePlaylist.set(defaultPlaylist);
        context.set({ provider: 'xtreams', playlistId: 'portal-1' });
        runtime.supportsXtreamSqliteDataSource = true;
        stalkerView.set(null);
        backgroundJobs.set([]);
        runStalkerAction.mockClear();
        cancelXtreamImport.mockClear();
        refreshCurrentPlaylist.mockClear();
        TestBed.configureTestingModule({
            imports: [TranslateModule.forRoot()],
            providers: [
                WorkspaceShellCatalogSyncService,
                {
                    provide: XtreamStore,
                    useValue: {
                        playlistId: signal('portal-1'),
                        isContentInitialized,
                        isContentBlocked,
                        isAwaitingRestoreImport,
                        liveStreams: signal(new Array(1200)),
                        vodStreams: signal(new Array(34)),
                        serialStreams: signal(new Array(5)),
                    },
                },
                {
                    provide: WorkspaceShellXtreamImportService,
                    useValue: {
                        catalogSyncView: syncingView,
                        activeRefreshPreparation: refreshPreparation,
                        cancelXtreamImport,
                    },
                },
                {
                    provide: WorkspaceShellHeaderService,
                    useValue: { canRefreshPlaylist, refreshCurrentPlaylist },
                },
                { provide: RuntimeCapabilitiesService, useValue: runtime },
                {
                    provide: WorkspaceShellStalkerCatalogSyncService,
                    useValue: {
                        view: stalkerView,
                        backgroundJobs,
                        runAction: runStalkerAction,
                    },
                },
                {
                    provide: WorkspaceShellRouteStateService,
                    useValue: {
                        currentContext: context,
                        activePlaylist,
                    },
                },
            ],
        });
        await loadProvidedPortalStores({ xtream: true });
        service = TestBed.inject(WorkspaceShellCatalogSyncService);
    });

    afterEach(() => {
        jest.useRealTimers();
    });

    it('rests as a sync button that tells what the saved catalog holds', () => {
        const view = service.view();

        expect(view?.state).toBe('idle');
        expect(view?.title).toBe('Demo portal');
        expect(view?.status).toContain('CATALOG_SYNC_UPDATED');
        expect(view?.rows.map((row) => [row.id, row.detail])).toEqual([
            ['vod', '34'],
            ['live', '1,200'],
        ]);
        expect(view?.actionDisabled).toBe(false);

        service.runAction();
        expect(refreshCurrentPlaylist).toHaveBeenCalledTimes(1);
        expect(cancelXtreamImport).not.toHaveBeenCalled();
    });

    it('keeps the sync of a source the user left out of other headers', () => {
        syncingView.set(SYNCING_VIEW);
        context.set({ provider: 'xtreams', playlistId: 'portal-2' });
        expect(service.view()).toBeNull();

        context.set({ provider: 'stalker', playlistId: 'portal-1' });
        expect(service.view()).toBeNull();

        service.runAction();
        expect(cancelXtreamImport).not.toHaveBeenCalled();
    });

    it('formats with app languages that are not BCP 47 tags', () => {
        TestBed.inject(TranslateService).use('zhtw');

        expect(service.view()?.status).toContain('CATALOG_SYNC_UPDATED');
        expect(service.view()?.rows[1].detail).toBe('1,200');
    });

    it('disables Refresh while the source cannot be refreshed', () => {
        canRefreshPlaylist.set(false);

        expect(service.view()?.actionDisabled).toBe(true);
    });

    it('shows the running sync and stops it on request', () => {
        syncingView.set(SYNCING_VIEW);

        expect(service.view()).toBe(SYNCING_VIEW);

        service.runAction();
        expect(cancelXtreamImport).toHaveBeenCalledTimes(1);
        expect(refreshCurrentPlaylist).not.toHaveBeenCalled();
    });

    it('shows a check mark once the finished sync has published its catalog', () => {
        syncingView.set(SYNCING_VIEW);
        isContentInitialized.set(false);
        flush();
        // The session ends a moment before the store publishes the catalog.
        syncingView.set(null);
        flush();
        expect(service.view()?.state).toBeUndefined();
        expect(service.view()?.percent).toBeNull();

        isContentInitialized.set(true);
        flush();
        expect(service.view()?.state).toBe('done');

        flush(CATALOG_SYNC_DONE_FLASH_MS);
        expect(service.view()?.state).toBe('idle');
    });

    it('gives a stopped or failed sync no check mark and no button', () => {
        syncingView.set(SYNCING_VIEW);
        isContentInitialized.set(false);
        flush();
        isContentBlocked.set(true);
        syncingView.set(null);
        flush();
        expect(service.view()).toBeNull();

        // Nothing is left pending for the next successful load.
        isContentBlocked.set(false);
        isContentInitialized.set(true);
        flush();
        expect(service.view()?.state).toBe('idle');
    });

    it('falls back to the import date for a source never refreshed', () => {
        activePlaylist.set({
            _id: 'portal-1',
            title: 'Demo portal',
            importDate: '2026-01-02T10:30:00.000Z',
        });

        expect(service.view()?.status).toContain('CATALOG_SYNC_UPDATED');
    });

    it('keeps a progress ring while a refresh removes the old catalog', () => {
        refreshPreparation.set({ playlistId: 'portal-1' });

        const view = service.view();
        expect(view?.state).toBeUndefined();
        expect(view?.percent).toBeNull();
        expect(view?.actionLabel).toBeUndefined();
        // The panel is not left with a bare title while it waits.
        expect(view?.status).toBe(
            'WORKSPACE.SHELL.CATALOG_SYNC_STATUS_REFRESH'
        );

        // Between preparation and the first counted type of the re-import.
        refreshPreparation.set(null);
        isAwaitingRestoreImport.set(true);
        expect(service.view()?.status).toBe(
            'WORKSPACE.SHELL.CATALOG_SYNC_STATUS_REFRESH'
        );
        isAwaitingRestoreImport.set(false);

        // Another source being refreshed does not concern this header.
        refreshPreparation.set({ playlistId: 'portal-2' });
        expect(service.view()).toBeNull();
    });

    it.each([
        [
            'the browser build',
            () => (runtime.supportsXtreamSqliteDataSource = false),
        ],
        [
            'another provider',
            () => context.set({ provider: 'stalker', playlistId: 'portal-1' }),
        ],
        [
            'another source',
            () => context.set({ provider: 'xtreams', playlistId: 'portal-2' }),
        ],
        [
            'a catalog that is not loaded yet',
            () => isContentInitialized.set(false),
        ],
    ])('stays hidden for %s', (_name, arrange) => {
        arrange();

        expect(service.view()).toBeNull();
    });

    it('hands the button to a Stalker source with the local-copy experiment', () => {
        const view: CatalogSyncView = { ...SYNCING_VIEW, title: 'Stalker' };
        stalkerView.set(view);

        expect(service.view()).toBe(view);
        service.runAction('secondary');
        expect(runStalkerAction).toHaveBeenCalledWith('secondary');
        expect(refreshCurrentPlaylist).not.toHaveBeenCalled();
    });

    it('ignores a secondary action on an Xtream source', () => {
        service.runAction('secondary');

        expect(refreshCurrentPlaylist).not.toHaveBeenCalled();
        expect(cancelXtreamImport).not.toHaveBeenCalled();
    });

    describe('with copies of other sources running', () => {
        const job: CatalogSyncJob = {
            id: 'portal-9',
            title: 'Demo Stalker',
            tag: 'Stalker',
            state: 'running',
            percent: 30,
            detail: 'Movies · 30 of 100',
            stopLabel: 'Stop sync: Demo Stalker',
        };

        it('adds them under the panel of the open source', () => {
            backgroundJobs.set([job]);

            expect(service.view()).toMatchObject({
                state: 'idle',
                title: 'Demo portal',
                jobs: [job],
                activity: { state: 'syncing', percent: 30, count: 1 },
            });
        });

        it('keeps the button on pages that have no source', () => {
            context.set({ provider: 'dashboard', playlistId: '' });
            expect(service.view()).toBeNull();

            backgroundJobs.set([job]);

            expect(service.view()).toMatchObject({
                state: 'syncing',
                rows: [],
                jobs: [job],
            });
        });

        it('passes their actions on and stops the open import with the rest', () => {
            service.runAction({ job: 'portal-9', do: 'stop' });
            expect(runStalkerAction).toHaveBeenCalledWith({
                job: 'portal-9',
                do: 'stop',
            });
            expect(cancelXtreamImport).not.toHaveBeenCalled();
            expect(refreshCurrentPlaylist).not.toHaveBeenCalled();

            service.runAction('stop-all');
            expect(cancelXtreamImport).not.toHaveBeenCalled();

            syncingView.set(SYNCING_VIEW);
            service.runAction('stop-all');
            expect(runStalkerAction).toHaveBeenLastCalledWith('stop-all');
            expect(cancelXtreamImport).toHaveBeenCalledTimes(1);
        });
    });
});
