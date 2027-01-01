import { XtreamDeferredCatalogRestoreService } from '@iptvnator/services/xtream-catalog-restore';
import { LazySnackBar } from '@iptvnator/services/lazy-snack-bar';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { Store } from '@ngrx/store';
import { TranslateService } from '@ngx-translate/core';
import { DialogService } from '@iptvnator/ui/components';
import {
    DataService,
    DatabaseService,
    DbOperationEvent,
    PlaybackPositionService,
    SourceActivityService,
} from '@iptvnator/services';
import {
    CONNECTIVITY_GUARD_RESET,
    PlaylistMeta,
} from '@iptvnator/shared/interfaces';
import {
    XtreamRefreshFlowService,
    type XtreamRefreshProgressReporter,
    type XtreamRefreshRun,
} from './xtream-refresh-flow.service';

const ERROR_TOAST = expect.objectContaining({
    politeness: 'assertive',
    panelClass: expect.arrayContaining(['app-notification--error']),
});

function createAbortError(): Error {
    const error = new Error('Cancelled');
    error.name = 'AbortError';
    return error;
}

function createPlaylistMeta(
    overrides: Partial<PlaylistMeta> = {}
): PlaylistMeta {
    return {
        _id: 'playlist-1',
        title: 'Xtream Playlist',
        serverUrl: 'http://panel.example:8080',
        username: 'demo',
        password: 'secret',
        ...overrides,
    } as PlaylistMeta;
}

/**
 * Records the reporter contract as the flow exercises it. `overrides` replaces
 * individual hooks — notably `isBusy`, and `waitForVisibleProgress`, which the
 * sources page deliberately does not implement.
 */
function createReporter(
    overrides: Partial<XtreamRefreshProgressReporter> = {}
) {
    const calls: string[] = [];
    const runs: XtreamRefreshRun[] = [];
    const events: DbOperationEvent[] = [];

    const reporter: XtreamRefreshProgressReporter = {
        isBusy: () => false,
        begin: (run) => {
            calls.push('begin');
            runs.push(run);
        },
        report: (run, event) => {
            calls.push('report');
            runs.push(run);
            events.push(event);
        },
        end: (run) => {
            calls.push('end');
            runs.push(run);
        },
        ...overrides,
    };

    return { reporter, calls, runs, events };
}

describe('XtreamRefreshFlowService', () => {
    let service: XtreamRefreshFlowService;
    let confirmPromise: Promise<void> | undefined;
    let order: string[];
    let databaseService: {
        restoreXtreamFavoriteSnapshots: jest.Mock;
        readAppState: jest.Mock;
        setAppState: jest.Mock;
        getXtreamImportStatus: jest.Mock;
        getAllXtreamCategories: jest.Mock;
        createOperationId: jest.Mock;
        deleteXtreamPlaylistContent: jest.Mock;
        updateXtreamPlaylistDetails: jest.Mock;
    };
    let dataService: { sendIpcEvent: jest.Mock };
    let dialogService: { openConfirmDialog: jest.Mock };
    let playbackPositionService: { getAllPlaybackPositions: jest.Mock };
    let router: { navigate: jest.Mock };
    let snackBar: { open: jest.Mock };
    let store: { dispatch: jest.Mock };

    beforeEach(() => {
        localStorage.clear();
        // This suite covers the refresh that clears first, which stays behind
        // the kill switch and for sources with a restore still pending.
        localStorage.setItem('iptvnator.xtreamRefreshInPlace', 'off');
        confirmPromise = undefined;
        order = [];

        databaseService = {
            readAppState: jest.fn().mockResolvedValue({ value: null }),
            setAppState: jest.fn().mockResolvedValue(true),
            getXtreamImportStatus: jest.fn().mockResolvedValue('completed'),
            getAllXtreamCategories: jest.fn().mockResolvedValue([]),
            restoreXtreamFavoriteSnapshots: jest.fn(() => {
                order.push('save-favorites');
                return Promise.resolve();
            }),
            createOperationId: jest.fn((prefix: string) => `${prefix}-op`),
            deleteXtreamPlaylistContent: jest.fn(() => {
                order.push('delete');
                return Promise.resolve({
                    success: true,
                    favorites: [],
                    recentlyViewed: [],
                    hiddenCategories: [],
                });
            }),
            updateXtreamPlaylistDetails: jest.fn().mockResolvedValue(true),
        };
        dataService = {
            sendIpcEvent: jest.fn((event: string) => {
                order.push(`ipc:${event}`);
                return Promise.resolve({ success: true });
            }),
        };
        dialogService = {
            openConfirmDialog: jest.fn(
                ({ onConfirm }: { onConfirm?: () => Promise<void> }) => {
                    confirmPromise = onConfirm?.();
                }
            ),
        };
        playbackPositionService = {
            getAllPlaybackPositions: jest.fn().mockResolvedValue([]),
        };
        router = { navigate: jest.fn().mockResolvedValue(true) };
        snackBar = { open: jest.fn().mockResolvedValue(null) };
        store = { dispatch: jest.fn() };

        TestBed.configureTestingModule({
            providers: [
                XtreamRefreshFlowService,
                { provide: Router, useValue: router },
                { provide: Store, useValue: store },
                {
                    provide: TranslateService,
                    useValue: { instant: jest.fn((key: string) => key) },
                },
                { provide: LazySnackBar, useValue: snackBar },
                { provide: DialogService, useValue: dialogService },
                { provide: DatabaseService, useValue: databaseService },
                { provide: DataService, useValue: dataService },
                {
                    provide: PlaybackPositionService,
                    useValue: playbackPositionService,
                },
            ],
        });

        service = TestBed.inject(XtreamRefreshFlowService);
    });

    afterEach(() => {
        jest.restoreAllMocks();
        localStorage.clear();
    });

    it('journals ordinary selective refresh before deleting and parks cache-only recovery', async () => {
        service.confirmAndRefresh(
            createPlaylistMeta({ xtreamContentTypes: ['movie'] }),
            createReporter().reporter
        );
        await confirmPromise;
        expect(databaseService.setAppState).toHaveBeenCalledWith(
            'xtream-history-recovery:playlist-1',
            expect.any(String)
        );
        expect(
            databaseService.setAppState.mock.invocationCallOrder[0]
        ).toBeLessThan(
            databaseService.deleteXtreamPlaylistContent.mock
                .invocationCallOrder[0]
        );
        expect(
            JSON.parse(localStorage.getItem('xtream-restore-playlist-1')!)
        ).toEqual(
            expect.objectContaining({
                preservePlaybackPositions: true,
                catalogSnapshot: expect.objectContaining({ generation: null }),
            })
        );
        expect(
            playbackPositionService.getAllPlaybackPositions
        ).not.toHaveBeenCalled();
    });

    it('retains the old catalog if native recovery cannot be registered', async () => {
        databaseService.setAppState.mockResolvedValue(false);
        jest.spyOn(console, 'error').mockImplementation(() => undefined);
        service.confirmAndRefresh(
            createPlaylistMeta(),
            createReporter().reporter
        );
        await confirmPromise;
        expect(
            databaseService.deleteXtreamPlaylistContent
        ).not.toHaveBeenCalled();
        expect(router.navigate).not.toHaveBeenCalled();
    });

    it('retains the old catalog if recovery cannot be parked before deletion', async () => {
        jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
            throw new Error('storage unavailable');
        });
        jest.spyOn(console, 'error').mockImplementation(() => undefined);
        service.confirmAndRefresh(
            createPlaylistMeta(),
            createReporter().reporter
        );
        await confirmPromise;
        expect(
            databaseService.deleteXtreamPlaylistContent
        ).not.toHaveBeenCalled();
    });

    it('preserves a pending explicit archive instead of replacing it with a cache snapshot', async () => {
        const archive = {
            favorites: [],
            hiddenCategories: [],
            recentlyViewed: [
                { contentType: 'movie', xtreamId: 22, viewedAt: 'archive' },
            ],
            playbackPositions: [
                { contentXtreamId: 22, contentType: 'vod', positionSeconds: 9 },
            ],
        };
        localStorage.setItem(
            'xtream-restore-playlist-1',
            JSON.stringify(archive)
        );
        service.confirmAndRefresh(
            createPlaylistMeta(),
            createReporter().reporter
        );
        await confirmPromise;
        expect(databaseService.setAppState).toHaveBeenCalledWith(
            'xtream-history-recovery:playlist-1',
            ''
        );
        expect(
            JSON.parse(localStorage.getItem('xtream-restore-playlist-1')!)
        ).toEqual(archive);
    });

    it('retains current visibility when restarting an older cache recovery', async () => {
        localStorage.setItem(
            'xtream-restore-playlist-1',
            JSON.stringify({
                favorites: [],
                playbackPositions: [],
                preservePlaybackPositions: true,
                hiddenCategories: [{ categoryType: 'live', xtreamId: 1 }],
                recentlyViewed: [],
            })
        );
        databaseService.getAllXtreamCategories.mockImplementation(
            async (_id, type) =>
                type === 'live'
                    ? [{ type: 'live', xtream_id: 1, hidden: false }]
                    : []
        );
        service.confirmAndRefresh(
            createPlaylistMeta(),
            createReporter().reporter
        );
        await confirmPromise;
        expect(
            JSON.parse(localStorage.getItem('xtream-restore-playlist-1')!)
                .hiddenCategories
        ).toEqual([]);
        expect(databaseService.deleteXtreamPlaylistContent).toHaveBeenCalled();
    });

    it('registers still-dormant owned history when a pending refresh has no active native journal', async () => {
        const deferred = new XtreamDeferredCatalogRestoreService();
        deferred.prepare(
            'playlist-1',
            {
                favorites: [],
                hiddenCategories: [],
                playbackPositions: [],
                recentlyViewed: [
                    {
                        contentType: 'series',
                        xtreamId: 33,
                        viewedAt: 'dormant',
                    },
                ],
            },
            []
        );
        const snapshot = deferred.getSnapshot('playlist-1');
        localStorage.setItem(
            'xtream-restore-playlist-1',
            JSON.stringify({
                favorites: [],
                hiddenCategories: [],
                playbackPositions: [],
                recentlyViewed: [],
                preservePlaybackPositions: true,
                catalogSnapshot: {
                    key: snapshot.key,
                    generation: snapshot.generation,
                },
            })
        );
        service.confirmAndRefresh(
            createPlaylistMeta(),
            createReporter().reporter
        );
        await confirmPromise;
        expect(
            JSON.parse(databaseService.setAppState.mock.calls[0][1])
                .recentlyViewed
        ).toEqual([
            { contentType: 'series', xtreamId: 33, viewedAt: 'dormant' },
        ]);
    });

    it('converts legacy pending favorites before deleting or replacing the old catalog', async () => {
        localStorage.setItem(
            'xtream-restore-playlist-1',
            JSON.stringify({
                favorites: [{ contentType: 'movie', xtreamId: 7 }],
                hiddenCategories: [],
                recentlyViewed: [],
                playbackPositions: [],
            })
        );
        service.confirmAndRefresh(
            createPlaylistMeta(),
            createReporter().reporter
        );
        await confirmPromise;
        expect(
            databaseService.restoreXtreamFavoriteSnapshots
        ).toHaveBeenCalledWith(
            'playlist-1',
            [{ contentType: 'movie', xtreamId: 7 }],
            undefined
        );
        expect(order.indexOf('save-favorites')).toBeLessThan(
            order.indexOf('delete')
        );
    });

    it('preserves legacy pending state and the catalog when durable conversion fails', async () => {
        const pending = JSON.stringify({
            favorites: [{ contentType: 'movie', xtreamId: 7 }],
        });
        localStorage.setItem('xtream-restore-playlist-1', pending);
        databaseService.restoreXtreamFavoriteSnapshots.mockRejectedValue(
            new Error('SQLite unavailable')
        );
        jest.spyOn(console, 'error').mockImplementation(() => undefined);
        service.confirmAndRefresh(
            createPlaylistMeta(),
            createReporter().reporter
        );
        await confirmPromise;
        expect(
            databaseService.deleteXtreamPlaylistContent
        ).not.toHaveBeenCalled();
        expect(localStorage.getItem('xtream-restore-playlist-1')).toBe(pending);
    });

    it('ignores a confirmation that arrives while the playlist is already busy', async () => {
        const { reporter, calls } = createReporter({ isBusy: () => true });

        service.confirmAndRefresh(createPlaylistMeta(), reporter);
        await confirmPromise;

        expect(calls).toEqual([]);
        expect(databaseService.createOperationId).not.toHaveBeenCalled();
        expect(
            databaseService.deleteXtreamPlaylistContent
        ).not.toHaveBeenCalled();
        expect(dataService.sendIpcEvent).not.toHaveBeenCalled();
    });

    it('holds the source in the shared registry for the run, and skips a held one', async () => {
        const activity = TestBed.inject(SourceActivityService);
        const item = createPlaylistMeta();
        let heldDuringDelete = false;
        let runningDuringDelete = false;
        databaseService.deleteXtreamPlaylistContent.mockImplementationOnce(
            () => {
                heldDuringDelete = activity.isBusy(item._id);
                runningDuringDelete = service.isRunning(item._id);
                return Promise.resolve({
                    success: true,
                    favorites: [],
                    recentlyViewed: [],
                    hiddenCategories: [],
                });
            }
        );
        service.confirmAndRefresh(item, createReporter().reporter);
        await confirmPromise;
        expect(heldDuringDelete).toBe(true);
        expect(runningDuringDelete).toBe(true);
        expect(activity.isBusy(item._id)).toBe(false);
        expect(service.isRunning(item._id)).toBe(false);

        // A delete or another refresh already holds it: nothing runs.
        const release = activity.begin([item._id]);
        const second = createReporter();
        service.confirmAndRefresh(item, second.reporter);
        await confirmPromise;
        expect(second.calls).toEqual([]);
        expect(
            databaseService.deleteXtreamPlaylistContent
        ).toHaveBeenCalledTimes(1);
        release();
    });

    it('serializes destructive runs for one playlist across entry points', async () => {
        const item = createPlaylistMeta();
        const confirms: Array<Promise<void> | undefined> = [];
        let deleteStarted!: () => void;
        const deleteHasStarted = new Promise<void>((resolve) => {
            deleteStarted = resolve;
        });
        let releaseDelete!: (state: unknown) => void;
        const deleteSettles = new Promise((resolve) => {
            releaseDelete = resolve;
        });

        databaseService.deleteXtreamPlaylistContent.mockImplementation(() => {
            order.push('delete');
            deleteStarted();
            return deleteSettles;
        });
        dialogService.openConfirmDialog.mockImplementation(
            ({ onConfirm }: { onConfirm?: () => Promise<void> }) => {
                confirms.push(onConfirm?.());
            }
        );

        const header = createReporter();
        const sourcesRow = createReporter();

        service.confirmAndRefresh(item, header.reporter);
        await deleteHasStarted;

        // The row's reporter honestly reports "not busy": it tracks its own id
        // set and never saw the header action start. Only the flow can refuse
        // this, and it would park an already-emptied catalog over the first
        // run's snapshot.
        const observedBeforeSecondConfirm = [...order];
        service.confirmAndRefresh(item, sourcesRow.reporter);
        await Promise.resolve();

        // Rejected before the connectivity-guard reset, not merely before the
        // delete: the reset is what re-opens the host after the failures that
        // led here, so a second one inside the first run's window would clear
        // evidence on behalf of a run that is not allowed to proceed. The
        // refused call must therefore add nothing at all.
        expect(order).toEqual(observedBeforeSecondConfirm);
        expect(order).toEqual([`ipc:${CONNECTIVITY_GUARD_RESET}`, 'delete']);
        expect(sourcesRow.calls).toEqual([]);
        expect(
            databaseService.deleteXtreamPlaylistContent
        ).toHaveBeenCalledTimes(1);
        expect(dataService.sendIpcEvent).toHaveBeenCalledTimes(1);

        releaseDelete({
            success: true,
            favorites: [],
            recentlyViewed: [],
            hiddenCategories: [],
        });
        await Promise.all(confirms);

        expect(header.calls).toEqual(['begin', 'end']);

        // The block lifts with the run: a refresh that already finished must
        // not strand the playlist.
        service.confirmAndRefresh(item, sourcesRow.reporter);
        await confirms[confirms.length - 1];

        expect(sourcesRow.calls).toEqual(['begin', 'end']);
        expect(
            databaseService.deleteXtreamPlaylistContent
        ).toHaveBeenCalledTimes(2);
    });

    it('marks the run busy before the guard reset and any destructive work', async () => {
        const { reporter, runs } = createReporter({
            begin: (run) => {
                order.push('begin');
                runs.push(run);
            },
        });

        service.confirmAndRefresh(createPlaylistMeta(), reporter);

        // Everything up to the first await has run: the reporter is already
        // busy (so an entry point rendering from `begin()` can paint) and the
        // guard reset is already on the wire, while nothing destructive has
        // started. `resetHostConnectivityGuard` dispatches its IPC
        // synchronously and only awaits the reply, hence the reset appearing
        // here rather than after the first tick.
        expect(order).toEqual(['begin', `ipc:${CONNECTIVITY_GUARD_RESET}`]);
        expect(runs[0]).toEqual({
            playlistId: 'playlist-1',
            operationId: 'xtream-refresh-op',
        });
        expect(
            databaseService.deleteXtreamPlaylistContent
        ).not.toHaveBeenCalled();

        await confirmPromise;
    });

    it('resets the connectivity guard, then waits for the reporter, then deletes', async () => {
        const { reporter } = createReporter({
            waitForVisibleProgress: () => {
                order.push('wait');
                return Promise.resolve();
            },
        });
        const item = createPlaylistMeta();

        service.confirmAndRefresh(item, reporter);
        await confirmPromise;

        expect(order).toEqual([
            `ipc:${CONNECTIVITY_GUARD_RESET}`,
            'wait',
            'delete',
        ]);
        expect(dataService.sendIpcEvent).toHaveBeenCalledWith(
            CONNECTIVITY_GUARD_RESET,
            { url: item.serverUrl }
        );
    });

    it.each<{
        types: PlaylistMeta['xtreamContentTypes'];
        section: string | null;
    }>([
        { types: ['live'], section: 'live' },
        { types: ['series'], section: 'series' },
        { types: ['series', 'live'], section: 'live' },
        { types: ['series', 'movie', 'live'], section: 'vod' },
        { types: [], section: null },
    ])(
        'returns to an enabled section after refreshing $types',
        async ({ types, section }) => {
            const { reporter } = createReporter();
            const item = { ...createPlaylistMeta(), xtreamContentTypes: types };
            service.confirmAndRefresh(item, reporter);
            await confirmPromise;
            expect(router.navigate).toHaveBeenCalledWith([
                '/workspace',
                'xtreams',
                item._id,
                ...(section ? [section] : []),
            ]);
        }
    );

    it('completes for a reporter that implements no paint hook', async () => {
        const { reporter, calls } = createReporter();
        const item = createPlaylistMeta();

        service.confirmAndRefresh(item, reporter);
        await confirmPromise;

        expect(order).toEqual([`ipc:${CONNECTIVITY_GUARD_RESET}`, 'delete']);
        expect(calls).toEqual(['begin', 'end']);
        expect(router.navigate).toHaveBeenCalledWith([
            '/workspace',
            'xtreams',
            item._id,
            'vod',
        ]);
    });

    it('forwards delete progress to the reporter under the same run', async () => {
        const { reporter, events, runs } = createReporter();
        const progressEvent: DbOperationEvent = {
            operation: 'delete-xtream-content',
            operationId: 'xtream-refresh-op',
            status: 'progress',
            phase: 'deleting-content',
            current: 50,
            total: 100,
        };
        databaseService.deleteXtreamPlaylistContent.mockImplementation(
            (
                _playlistId: string,
                options?: {
                    operationId?: string;
                    onEvent?: (event: DbOperationEvent) => void;
                }
            ) => {
                options?.onEvent?.(progressEvent);
                return Promise.resolve({
                    success: true,
                    favorites: [],
                    recentlyViewed: [],
                    hiddenCategories: [],
                });
            }
        );

        service.confirmAndRefresh(createPlaylistMeta(), reporter);
        await confirmPromise;

        expect(events).toEqual([progressEvent]);
        // Every hook sees the same run, so a reporter can scope its state to
        // this operation and ignore events from an older one.
        expect(new Set(runs.map(({ operationId }) => operationId))).toEqual(
            new Set(['xtream-refresh-op'])
        );
    });

    it('ends the run without an error toast when the delete is aborted', async () => {
        const { reporter, calls } = createReporter();
        databaseService.deleteXtreamPlaylistContent.mockRejectedValue(
            createAbortError()
        );

        service.confirmAndRefresh(createPlaylistMeta(), reporter);
        await confirmPromise;

        expect(calls).toEqual(['begin', 'end']);
        expect(snackBar.open).not.toHaveBeenCalledWith(
            'HOME.PLAYLISTS.REFRESH_XTREAM_DIALOG.ERROR',
            undefined,
            { duration: 3000 }
        );
        expect(router.navigate).not.toHaveBeenCalled();
    });

    it('reports a failed delete and still ends the run', async () => {
        const consoleErrorSpy = jest
            .spyOn(console, 'error')
            .mockImplementation();
        const { reporter, calls } = createReporter();
        databaseService.deleteXtreamPlaylistContent.mockRejectedValue(
            new Error('Refresh failed')
        );

        service.confirmAndRefresh(createPlaylistMeta(), reporter);
        await confirmPromise;

        expect(calls).toEqual(['begin', 'end']);
        expect(snackBar.open).toHaveBeenCalledWith(
            'HOME.PLAYLISTS.REFRESH_XTREAM_DIALOG.ERROR',
            'CLOSE',
            ERROR_TOAST
        );
        expect(router.navigate).not.toHaveBeenCalled();
        expect(consoleErrorSpy).toHaveBeenCalled();
    });
    describe('clearCatalog', () => {
        it('parks the user data and deletes the catalog without re-importing it', async () => {
            const { reporter, calls } = createReporter();

            await expect(
                service.clearCatalog(createPlaylistMeta(), reporter)
            ).resolves.toBe(true);

            expect(calls[0]).toBe('begin');
            expect(calls[calls.length - 1]).toBe('end');
            expect(
                localStorage.getItem('xtream-restore-playlist-1')
            ).not.toBeNull();
            expect(
                databaseService.setAppState.mock.invocationCallOrder[0]
            ).toBeLessThan(
                databaseService.deleteXtreamPlaylistContent.mock
                    .invocationCallOrder[0]
            );
            // No navigation or toast, but the update date moves so an account
            // that is already open in this session imports again.
            expect(router.navigate).not.toHaveBeenCalled();
            expect(snackBar.open).not.toHaveBeenCalled();
            expect(
                databaseService.updateXtreamPlaylistDetails
            ).toHaveBeenCalledWith(
                expect.objectContaining({ id: 'playlist-1' })
            );
            expect(store.dispatch).toHaveBeenCalledTimes(1);
            expect(dataService.sendIpcEvent).not.toHaveBeenCalled();
        });

        it('resolves false and leaves the toast to the caller when the delete fails', async () => {
            jest.spyOn(console, 'error').mockImplementation();
            databaseService.deleteXtreamPlaylistContent.mockRejectedValue(
                new Error('Delete failed')
            );

            await expect(
                service.clearCatalog(
                    createPlaylistMeta(),
                    createReporter().reporter
                )
            ).resolves.toBe(false);
            expect(snackBar.open).not.toHaveBeenCalled();
        });

        it('skips a source that already has a run in flight', async () => {
            const { reporter } = createReporter({ isBusy: () => true });

            await expect(
                service.clearCatalog(createPlaylistMeta(), reporter)
            ).resolves.toBe(false);
            expect(
                databaseService.deleteXtreamPlaylistContent
            ).not.toHaveBeenCalled();
        });
    });
});
