import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { PlaylistRefreshActionService } from '@iptvnator/playlist/shared/ui';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access/store';
import { loadProvidedPortalStores } from './portal-stores/portal-stores.testing';
import { RuntimeCapabilitiesService } from '@iptvnator/services';
import { XTREAM_LOCAL_LOAD_OVERLAY_DELAY_MS } from './helpers/workspace-shell-constants';
import { WorkspaceShellRouteStateService } from './workspace-shell-route-state.service';
import { WorkspaceShellXtreamImportService } from './workspace-shell-xtream-import.service';

describe('WorkspaceShellXtreamImportService', () => {
    it('re-words the import overlay after a runtime language switch', async () => {
        TestBed.configureTestingModule({
            imports: [TranslateModule.forRoot()],
            providers: [
                WorkspaceShellXtreamImportService,
                {
                    provide: XtreamStore,
                    useValue: {
                        getImportCount: signal(0),
                        itemsToImport: signal(0),
                        activeImportContentType: signal(null),
                        activeImportCurrentCount: signal(0),
                        activeImportTotalCount: signal(0),
                        currentImportPhase: signal(null),
                        isCancellingImport: signal(false),
                    },
                },
                {
                    provide: PlaylistRefreshActionService,
                    useValue: { refreshPreparation: signal(null) },
                },
                { provide: RuntimeCapabilitiesService, useValue: {} },
                { provide: WorkspaceShellRouteStateService, useValue: {} },
            ],
        });
        await loadProvidedPortalStores({ xtream: true });
        const translate = TestBed.inject(TranslateService);
        translate.setTranslation('en', {
            WORKSPACE: { SHELL: { XTREAM_IMPORT_TITLE: 'Importing' } },
        });
        translate.setTranslation('ru', {
            WORKSPACE: { SHELL: { XTREAM_IMPORT_TITLE: 'Импорт' } },
        });
        translate.use('en');
        // The shell provides this service, so it outlives the Settings
        // visit where the language is switched.
        const service = TestBed.inject(WorkspaceShellXtreamImportService);

        expect(service.xtreamImportTitleLabel()).toBe('Importing');

        translate.use('ru');

        expect(service.xtreamImportTitleLabel()).toBe('Импорт');
    });

    describe('import overlay visibility', () => {
        let preloadStore = true;
        const activeImportSessionId = signal<string | null>(null);
        const isImporting = signal(false);
        const isAwaitingRestoreImport = signal(false);
        const refreshPreparation = signal<{ playlistId: string } | null>(null);
        const loadStates = signal<Record<string, string>>({});
        const activeImportContentType = signal<string | null>(null);
        const activeImportCurrentCount = signal(0);
        const activeImportTotalCount = signal(0);
        const isCancellingImport = signal(false);
        const currentPlaylist = signal<{
            xtreamContentTypes?: string[];
        } | null>(null);
        const currentSection = signal('vod');
        const selectedContentType = signal('vod');
        const catalogHeadItems = signal<unknown[] | null>(null);
        const storePlaylistId = signal<string | null>('portal-1');
        const runtime = { isElectron: true };
        let service: WorkspaceShellXtreamImportService;

        beforeEach(async () => {
            jest.useFakeTimers();
            activeImportSessionId.set(null);
            isImporting.set(false);
            isAwaitingRestoreImport.set(false);
            refreshPreparation.set(null);
            loadStates.set({
                live: 'loading',
                vod: 'loading',
                series: 'loading',
            });
            activeImportContentType.set(null);
            activeImportCurrentCount.set(0);
            activeImportTotalCount.set(0);
            isCancellingImport.set(false);
            currentPlaylist.set(null);
            currentSection.set('vod');
            selectedContentType.set('vod');
            catalogHeadItems.set(null);
            storePlaylistId.set('portal-1');
            TestBed.configureTestingModule({
                imports: [TranslateModule.forRoot()],
                providers: [
                    WorkspaceShellXtreamImportService,
                    {
                        provide: XtreamStore,
                        useValue: {
                            activeImportSessionId,
                            isImporting,
                            isAwaitingRestoreImport,
                            contentInitBlockReason: signal(null),
                            contentLoadStateByType: loadStates,
                            activeImportContentType,
                            activeImportCurrentCount,
                            activeImportTotalCount,
                            isCancellingImport,
                            currentPlaylist,
                            playlistId: storePlaylistId,
                            selectedContentType,
                            catalogHeadItems,
                        },
                    },
                    {
                        provide: PlaylistRefreshActionService,
                        useValue: { refreshPreparation },
                    },
                    { provide: RuntimeCapabilitiesService, useValue: runtime },
                    {
                        provide: WorkspaceShellRouteStateService,
                        useValue: {
                            currentRoute: signal({ kind: 'xtreams' }),
                            currentContext: signal({
                                provider: 'xtreams',
                                playlistId: 'portal-1',
                            }),
                            currentSection,
                        },
                    },
                ],
            });
            if (preloadStore) {
                await loadProvidedPortalStores({ xtream: true });
            }
            service = TestBed.inject(WorkspaceShellXtreamImportService);
        });

        afterEach(() => {
            jest.useRealTimers();
        });

        /** Lets the delay effect react, then advances the fake clock. */
        function advance(ms: number): void {
            TestBed.tick();
            jest.advanceTimersByTime(ms);
            TestBed.tick();
        }

        describe('before the Xtream store has loaded', () => {
            beforeAll(() => {
                preloadStore = false;
            });
            afterAll(() => {
                preloadStore = true;
            });

            it('shows nothing, then follows the store once it loads', async () => {
                activeImportSessionId.set('session-1');
                isImporting.set(true);
                advance(XTREAM_LOCAL_LOAD_OVERLAY_DELAY_MS);
                expect(service.showXtreamImportOverlay()).toBe(false);
                expect(service.isSourceBusy('portal-1')).toBe(false);

                await loadProvidedPortalStores({ xtream: true });
                advance(0);

                expect(service.showXtreamImportOverlay()).toBe(true);
            });
        });

        it('never shows the overlay for a saved-catalog load that finishes quickly', () => {
            // A warm open: the session starts and only reads SQLite
            // ('loading-cached' leaves isImporting false).
            activeImportSessionId.set('session-1');
            advance(XTREAM_LOCAL_LOAD_OVERLAY_DELAY_MS - 1);
            expect(service.showXtreamImportOverlay()).toBe(false);

            activeImportSessionId.set(null);
            advance(XTREAM_LOCAL_LOAD_OVERLAY_DELAY_MS);
            expect(service.showXtreamImportOverlay()).toBe(false);
        });

        it('shows the overlay once a saved-catalog load outlasts the delay', () => {
            activeImportSessionId.set('session-1');
            advance(XTREAM_LOCAL_LOAD_OVERLAY_DELAY_MS);
            expect(service.showXtreamImportOverlay()).toBe(true);

            activeImportSessionId.set(null);
            advance(0);
            expect(service.showXtreamImportOverlay()).toBe(false);
        });

        it('leaves a section uncovered that shows the first page of its saved list', () => {
            activeImportSessionId.set('session-1');
            catalogHeadItems.set([{ id: 1 }]);
            advance(XTREAM_LOCAL_LOAD_OVERLAY_DELAY_MS * 3);
            expect(service.showXtreamImportOverlay()).toBe(false);

            // The page belongs to the selected section only.
            selectedContentType.set('series');
            advance(XTREAM_LOCAL_LOAD_OVERLAY_DELAY_MS);
            expect(service.showXtreamImportOverlay()).toBe(true);

            selectedContentType.set('vod');
            advance(0);
            expect(service.showXtreamImportOverlay()).toBe(false);

            // The view stopped showing it (another order was chosen).
            catalogHeadItems.set(null);
            advance(XTREAM_LOCAL_LOAD_OVERLAY_DELAY_MS);
            expect(service.showXtreamImportOverlay()).toBe(true);
        });

        it('restarts the delay for the next load', () => {
            activeImportSessionId.set('session-1');
            advance(XTREAM_LOCAL_LOAD_OVERLAY_DELAY_MS);
            activeImportSessionId.set(null);
            advance(0);

            activeImportSessionId.set('session-2');
            advance(0);
            expect(service.showXtreamImportOverlay()).toBe(false);
        });

        it('shows the overlay at once for a remote import', () => {
            activeImportSessionId.set('session-1');
            advance(0);
            expect(service.showXtreamImportOverlay()).toBe(false);

            // A remote phase marks the session as a real import.
            isImporting.set(true);
            expect(service.showXtreamImportOverlay()).toBe(true);
        });

        it('keeps the delay while another playlist prepares a refresh', () => {
            refreshPreparation.set({ playlistId: 'other-playlist' });
            activeImportSessionId.set('session-1');
            advance(0);
            expect(service.showXtreamImportOverlay()).toBe(false);

            advance(XTREAM_LOCAL_LOAD_OVERLAY_DELAY_MS);
            expect(service.showXtreamImportOverlay()).toBe(true);
        });

        it('shows the overlay at once while a refresh prepares the playlist', () => {
            refreshPreparation.set({ playlistId: 'portal-1' });
            expect(service.showXtreamImportOverlay()).toBe(true);
        });

        describe('once the open section is ready', () => {
            beforeEach(() => {
                activeImportSessionId.set('session-1');
                isImporting.set(true);
                loadStates.set({
                    live: 'loading',
                    vod: 'ready',
                    series: 'loading',
                });
            });

            it('releases the section while other types still import', () => {
                expect(service.showXtreamImportOverlay()).toBe(false);

                currentSection.set('series');
                expect(service.showXtreamImportOverlay()).toBe(true);
            });

            it('keeps the overlay while the store still holds another source', () => {
                // Source A keeps importing after the route moved to B.
                storePlaylistId.set('portal-0');
                expect(service.showXtreamImportOverlay()).toBe(true);

                storePlaylistId.set('portal-1');
                expect(service.showXtreamImportOverlay()).toBe(false);
            });

            it('keeps the overlay after a refresh until its restore is applied', () => {
                // Before the session starts, right after preparation ends.
                isAwaitingRestoreImport.set(true);
                advance(0);
                expect(service.showXtreamImportOverlay()).toBe(true);

                activeImportSessionId.set('session-1');
                isImporting.set(true);
                loadStates.set({
                    live: 'loading',
                    vod: 'ready',
                    series: 'loading',
                });
                advance(0);
                expect(service.showXtreamImportOverlay()).toBe(true);

                isAwaitingRestoreImport.set(false);
                advance(0);
                expect(service.showXtreamImportOverlay()).toBe(false);
            });

            it('keeps search and Recently added waiting for every type', () => {
                currentSection.set('search');
                expect(service.showXtreamImportOverlay()).toBe(true);

                currentSection.set('recently-added');
                expect(service.showXtreamImportOverlay()).toBe(true);
            });

            it('still covers a ready section while a refresh prepares it', () => {
                refreshPreparation.set({ playlistId: 'portal-1' });
                expect(service.showXtreamImportOverlay()).toBe(true);
            });
        });

        describe('header sync indicator', () => {
            it('is hidden without a remote import', () => {
                expect(service.catalogSyncView()).toBeNull();

                // A warm open only reads the saved catalog.
                activeImportSessionId.set('session-1');
                expect(service.catalogSyncView()).toBeNull();
            });

            it('lists every enabled type with its state', () => {
                activeImportSessionId.set('session-1');
                isImporting.set(true);
                loadStates.set({
                    live: 'loading',
                    vod: 'ready',
                    series: 'loading',
                });
                activeImportContentType.set('live');
                activeImportCurrentCount.set(50);
                activeImportTotalCount.set(200);

                const view = service.catalogSyncView();

                expect(
                    view?.rows.map((row) => [row.id, row.state, row.percent])
                ).toEqual([
                    ['vod', 'done', 100],
                    ['live', 'running', 25],
                    ['series', 'queued', null],
                ]);
                // (100 + 25 + 0) / 3
                expect(view?.percent).toBe(42);
                expect(view?.actionDisabled).toBe(false);
                expect(view?.status).toBe(
                    'WORKSPACE.SHELL.CATALOG_SYNC_STATUS'
                );
                expect(view?.rows[0].detail).toBe(
                    'WORKSPACE.SHELL.CATALOG_SYNC_DONE'
                );

                // After a refresh no section opens early: a saved type is
                // not called done, and the panel says when sections reopen.
                isAwaitingRestoreImport.set(true);
                const refreshing = service.catalogSyncView();
                expect(refreshing?.status).toBe(
                    'WORKSPACE.SHELL.CATALOG_SYNC_STATUS_REFRESH'
                );
                expect(refreshing?.rows[0].detail).toBe(
                    'WORKSPACE.SHELL.CATALOG_SYNC_SAVED'
                );
            });

            it('never reports more than the announced total', () => {
                activeImportSessionId.set('session-1');
                isImporting.set(true);
                activeImportContentType.set('vod');
                activeImportCurrentCount.set(216);
                activeImportTotalCount.set(200);

                expect(service.catalogSyncView()?.rows[0].percent).toBe(100);
            });

            it('reports an unknown amount until the first save event', () => {
                activeImportSessionId.set('session-1');
                isImporting.set(true);
                activeImportContentType.set('vod');

                expect(service.catalogSyncView()?.rows[0]).toEqual(
                    expect.objectContaining({
                        id: 'vod',
                        state: 'running',
                        percent: null,
                    })
                );
            });

            it('leaves out types the source does not load', () => {
                currentPlaylist.set({ xtreamContentTypes: ['live'] });
                activeImportSessionId.set('session-1');
                isImporting.set(true);
                // The store marks a disabled type ready at once.
                loadStates.set({
                    live: 'loading',
                    vod: 'ready',
                    series: 'ready',
                });

                expect(
                    service.catalogSyncView()?.rows.map((row) => row.id)
                ).toEqual(['live']);
            });

            it('offers no stop action where the import cannot be stopped', () => {
                runtime.isElectron = false;
                try {
                    activeImportSessionId.set('session-1');
                    isImporting.set(true);

                    const view = service.catalogSyncView();
                    expect(view?.rows).toHaveLength(3);
                    expect(view?.actionLabel).toBeUndefined();
                } finally {
                    runtime.isElectron = true;
                }
            });

            it('is hidden during refresh preparation and disables a pending stop', () => {
                activeImportSessionId.set('session-1');
                isImporting.set(true);
                isCancellingImport.set(true);
                expect(service.catalogSyncView()?.actionDisabled).toBe(true);

                refreshPreparation.set({ playlistId: 'portal-1' });
                expect(service.catalogSyncView()).toBeNull();
            });
        });
    });
});
