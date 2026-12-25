import { signal } from '@angular/core';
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
import { LazySnackBar } from '@iptvnator/services/lazy-snack-bar';
import { XtreamSelectedCatalogRefreshService } from '@iptvnator/services/xtream-catalog-refresh';
import { PlaylistMeta } from '@iptvnator/shared/interfaces';
import {
    XtreamRefreshFlowService,
    type XtreamRefreshProgressReporter,
} from './xtream-refresh-flow.service';

const playlist = {
    _id: 'playlist-1',
    title: 'Sample account',
    serverUrl: 'http://panel.example:8080',
    username: 'demo',
    password: 'secret',
} as PlaylistMeta;

describe('XtreamRefreshFlowService in-place refresh', () => {
    let service: XtreamRefreshFlowService;
    let activity: SourceActivityService;
    let confirmPromise: Promise<void> | undefined;
    let events: DbOperationEvent[];
    let calls: string[];
    let reporter: XtreamRefreshProgressReporter;
    let statuses: string[];
    let database: Record<string, jest.Mock>;
    let router: { navigate: jest.Mock; url: string };
    let snackBar: { open: jest.Mock };
    let store: { dispatch: jest.Mock };
    let progress: ReturnType<typeof signal<unknown>>;
    let refreshSaved: jest.Mock;

    const run = async () => {
        service.confirmAndRefresh(playlist, reporter);
        await confirmPromise;
    };
    const toasts = () => snackBar.open.mock.calls.map((call) => call[0]);

    beforeEach(() => {
        localStorage.clear();
        jest.spyOn(console, 'error').mockImplementation(() => undefined);
        confirmPromise = undefined;
        events = [];
        calls = [];
        statuses = ['completed'];
        reporter = {
            isBusy: () => false,
            begin: () => calls.push('begin'),
            report: (_run, event) => events.push(event),
            end: () => calls.push('end'),
        };
        database = {
            getXtreamImportStatus: jest.fn(async () =>
                statuses.length > 1 ? statuses.shift() : statuses[0]
            ),
            updateXtreamPlaylistDetails: jest.fn().mockResolvedValue(true),
            deleteXtreamPlaylistContent: jest.fn(),
            hasXtreamContent: jest.fn().mockResolvedValue(true),
            readAppState: jest.fn().mockResolvedValue({ value: null }),
            setAppState: jest.fn().mockResolvedValue(true),
            createOperationId: jest.fn((prefix: string) => `${prefix}-op`),
        };
        router = {
            navigate: jest.fn().mockResolvedValue(true),
            url: '/workspace/sources',
        };
        snackBar = { open: jest.fn().mockResolvedValue(null) };
        store = { dispatch: jest.fn() };
        progress = signal<unknown>(null);
        refreshSaved = jest.fn().mockResolvedValue(undefined);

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
                {
                    provide: DialogService,
                    useValue: {
                        openConfirmDialog: ({
                            onConfirm,
                        }: {
                            onConfirm?: () => Promise<void>;
                        }) => {
                            confirmPromise = onConfirm?.();
                        },
                    },
                },
                { provide: DatabaseService, useValue: database },
                {
                    provide: DataService,
                    useValue: {
                        sendIpcEvent: jest
                            .fn()
                            .mockResolvedValue({ success: true }),
                    },
                },
                {
                    provide: PlaybackPositionService,
                    useValue: { getAllPlaybackPositions: jest.fn() },
                },
                {
                    provide: XtreamSelectedCatalogRefreshService,
                    useValue: { progress, refresh: refreshSaved },
                },
            ],
        });
        service = TestBed.inject(XtreamRefreshFlowService);
        activity = TestBed.inject(SourceActivityService);
    });

    afterEach(() => {
        jest.restoreAllMocks();
        localStorage.clear();
    });

    it('keeps the saved catalog when the source does not answer', async () => {
        refreshSaved.mockRejectedValue(new Error('offline'));

        await run();

        expect(database['deleteXtreamPlaylistContent']).not.toHaveBeenCalled();
        expect(database['updateXtreamPlaylistDetails']).not.toHaveBeenCalled();
        expect(store.dispatch).not.toHaveBeenCalled();
        expect(router.navigate).not.toHaveBeenCalled();
        expect(toasts()).toEqual([
            'HOME.PLAYLISTS.REFRESH_XTREAM_DIALOG.ERROR_KEPT',
        ]);
        expect(calls).toEqual(['begin', 'end']);
        expect(activity.isBusy(playlist._id)).toBe(false);
    });

    it('says so when the source answers with an empty catalog', async () => {
        const emptied = new Error('empty');
        emptied.name = 'XtreamCatalogEmptiedError';
        refreshSaved.mockRejectedValue(emptied);

        await run();

        expect(database['updateXtreamPlaylistDetails']).not.toHaveBeenCalled();
        expect(toasts()).toEqual([
            'HOME.PLAYLISTS.REFRESH_XTREAM_DIALOG.EMPTY_CATALOG',
        ]);
    });

    it('replaces the catalog and opens the source the refresh was started for', async () => {
        await run();

        // The flow keeps its hold and tells the replacing service about it.
        expect(refreshSaved).toHaveBeenCalledWith(
            playlist,
            ['movie', 'live', 'series'],
            undefined,
            {
                isSaved: expect.any(Function),
                isUnchanged: expect.any(Function),
            },
            1
        );
        expect(database['deleteXtreamPlaylistContent']).not.toHaveBeenCalled();
        expect(database['updateXtreamPlaylistDetails']).toHaveBeenCalledWith({
            id: playlist._id,
            updateDate: expect.any(Number),
        });
        expect(store.dispatch).toHaveBeenCalledTimes(1);
        expect(router.navigate).toHaveBeenCalledWith([
            '/workspace',
            'xtreams',
            playlist._id,
            'vod',
        ]);
        expect(toasts()).toEqual(['HOME.PLAYLISTS.PLAYLIST_UPDATE_SUCCESS']);
    });

    it('counts the hold of an entry point that keeps one of its own', async () => {
        let release = () => undefined as void;
        reporter.begin = () => {
            release = activity.begin([playlist._id]);
        };
        reporter.end = () => release();

        await run();

        expect(refreshSaved.mock.calls[0][4]).toBe(2);
        expect(activity.isBusy(playlist._id)).toBe(false);
    });

    it('returns to the section when the address names a replaced category', async () => {
        router.url = `/workspace/xtreams/${playlist._id}/live/42?q=news`;

        await run();

        expect(router.navigate).toHaveBeenCalledWith([
            '/workspace',
            'xtreams',
            playlist._id,
            'live',
        ]);
    });

    it('reports success and keeps the address when the source returned the saved catalog', async () => {
        const unchanged = new Error('unchanged');
        unchanged.name = 'XtreamCatalogUnchangedError';
        refreshSaved.mockRejectedValue(unchanged);
        router.url = `/workspace/xtreams/${playlist._id}/live/42`;

        await run();

        expect(console.error).not.toHaveBeenCalled();
        expect(database['setAppState']).not.toHaveBeenCalled();
        expect(database['updateXtreamPlaylistDetails']).toHaveBeenCalledWith({
            id: playlist._id,
            updateDate: expect.any(Number),
        });
        expect(router.navigate).not.toHaveBeenCalled();
        expect(toasts()).toEqual(['HOME.PLAYLISTS.PLAYLIST_UPDATE_SUCCESS']);
    });

    it('does not pull the user back after they moved on', async () => {
        refreshSaved.mockImplementation(async () => {
            router.url = '/workspace/dashboard';
        });

        await run();

        expect(database['updateXtreamPlaylistDetails']).toHaveBeenCalled();
        expect(router.navigate).not.toHaveBeenCalled();
    });

    it('leaves an open source where it is and lets the new date reload it', async () => {
        router.url = `/workspace/xtreams/${playlist._id}/live`;

        await run();

        expect(store.dispatch).toHaveBeenCalledTimes(1);
        expect(router.navigate).not.toHaveBeenCalled();
    });

    it('hands a catalog that failed while being replaced to the import', async () => {
        statuses = ['completed', 'completed', 'completed', 'failed'];
        refreshSaved.mockRejectedValue(new Error('disk full'));

        await run();

        expect(database['updateXtreamPlaylistDetails']).toHaveBeenCalled();
        expect(router.navigate).toHaveBeenCalled();
        expect(toasts()).toEqual([
            'HOME.PLAYLISTS.REFRESH_XTREAM_DIALOG.ERROR',
        ]);
    });

    it('reloads the source when user data stayed parked after a failure', async () => {
        refreshSaved.mockImplementation(async () => {
            localStorage.setItem(
                'xtream-restore-playlist-1',
                JSON.stringify({ favorites: [], recentlyViewed: [] })
            );
            throw new Error('replay failed');
        });

        await run();

        expect(database['updateXtreamPlaylistDetails']).toHaveBeenCalled();
        expect(toasts()).toEqual([
            'HOME.PLAYLISTS.REFRESH_XTREAM_DIALOG.ERROR',
        ]);
    });

    it('finishes a pending restore the old way instead of downloading in place', async () => {
        localStorage.setItem(
            'xtream-restore-playlist-1',
            JSON.stringify({ favorites: [], recentlyViewed: [] })
        );
        database['deleteXtreamPlaylistContent'].mockRejectedValue(
            new Error('stop here')
        );

        await run();

        expect(refreshSaved).not.toHaveBeenCalled();
    });

    it('clears first when no section is selected', async () => {
        database['deleteXtreamPlaylistContent'].mockRejectedValue(
            new Error('stop here')
        );
        service.confirmAndRefresh(
            { ...playlist, xtreamContentTypes: [] },
            reporter
        );
        await confirmPromise;

        expect(refreshSaved).not.toHaveBeenCalled();
    });

    it('forwards download and save progress to the reporter', async () => {
        refreshSaved.mockImplementation(async () => {
            progress.set({
                playlistId: playlist._id,
                type: 'live',
                phase: 'loading-content',
                current: 0,
                total: 0,
            });
            TestBed.tick();
            progress.set({
                playlistId: 'another',
                type: 'live',
                phase: 'saving-content',
                current: 1,
                total: 2,
            });
            TestBed.tick();
        });

        await run();

        expect(events).toEqual([
            expect.objectContaining({
                operation: 'xtream-refresh-in-place',
                playlistId: playlist._id,
                phase: 'loading-content',
            }),
        ]);
        expect(events[0].operationId).toBeUndefined();
    });
});
