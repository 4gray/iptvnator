import { TestBed } from '@angular/core/testing';
import { DataService } from '@iptvnator/services';
import type {
    PlaylistMeta,
    StalkerCatalogPageWrite,
    StalkerCatalogTypeState,
} from '@iptvnator/shared/interfaces';
import { StalkerCatalogChecksService } from './stalker-catalog-checks.service';
import { STALKER_CATALOG_FAST_SYNC_KILL_SWITCH_KEY } from './stalker-catalog-quick-refresh';
import { StalkerCatalogSyncService } from './stalker-catalog-sync.service';
import { StalkerPortalRepairService } from './stalker-portal-repair.service';
import { StalkerSessionService } from './stalker-session.service';

jest.mock('@iptvnator/portal/shared/util', () => ({
    createLogger: () => ({
        debug: jest.fn(),
        info: jest.fn(),
        warn: jest.fn(),
        error: jest.fn(),
    }),
}));

const PLAYLIST = {
    _id: 'portal-1',
    title: 'Demo Stalker',
    portalUrl: 'http://demo.example/stalker_portal/server/load.php',
    macAddress: '00:1A:79:00:00:01',
    isFullStalkerPortal: false,
} as PlaylistMeta;
const OTHER = { ...PLAYLIST, _id: 'portal-2' } as PlaylistMeta;

type Params = Record<string, string | number>;

/** In-memory stand-in for the three database operations. */
class FakeCatalogDb {
    readonly states = new Map<string, StalkerCatalogTypeState>();
    readonly ids = new Map<string, Map<string, number>>();
    readonly writes: Array<{ playlistId: string } & StalkerCatalogPageWrite> =
        [];
    /** When a full pass is said to have ended. */
    completedAt = new Date().toISOString();

    get = jest.fn(async (playlistId: string) =>
        (['vod', 'series'] as const).flatMap((type) => {
            const state = this.states.get(`${playlistId}:${type}`);
            if (!state) return [];
            const rows = [...(this.ids.get(`${playlistId}:${type}`) ?? [])];
            return [
                {
                    ...state,
                    loaded: rows.filter(([, run]) => run === state.run).length,
                    stored: rows.length,
                },
            ];
        })
    );

    save = jest.fn(
        async (playlistId: string, page: StalkerCatalogPageWrite) => {
            this.writes.push({ playlistId, ...page });
            const key = `${playlistId}:${page.type}`;
            const rows = this.ids.get(key) ?? new Map<string, number>();
            this.ids.set(key, rows);
            const known = page.items.filter(
                (item) => (rows.get(item.providerId) ?? page.run) < page.run
            ).length;
            for (const item of page.items) rows.set(item.providerId, page.run);
            if (page.status === 'complete') {
                for (const [id, run] of rows) {
                    if (run >= page.run) continue;
                    if (page.keepUnseen) rows.set(id, page.run);
                    else rows.delete(id);
                }
            }
            const previous = this.states.get(key);
            this.states.set(key, {
                type: page.type,
                status: page.status,
                run: page.run,
                nextPage: page.nextPage,
                total: page.total ?? previous?.total ?? null,
                loaded: 0,
                stored: 0,
                completedAt:
                    page.status === 'complete' && !page.keepUnseen
                        ? this.completedAt
                        : (previous?.completedAt ?? null),
            });
            return { success: true, known };
        }
    );

    clear = jest.fn(async (playlistId: string) => {
        for (const type of ['vod', 'series']) {
            this.states.delete(`${playlistId}:${type}`);
            this.ids.delete(`${playlistId}:${type}`);
        }
        return { success: true };
    });
}

const settle = async (rounds = 40) => {
    for (let i = 0; i < rounds; i++) await Promise.resolve();
};

let service: StalkerCatalogSyncService;
/** The source whose catalog is being read, if any. */
const activePlaylistId = () =>
    Object.entries(service.all()).find(
        ([, snapshot]) => snapshot.activeType !== null
    )?.[0] ?? null;

describe('StalkerCatalogSyncService', () => {
    let db: FakeCatalogDb;
    let requests: Params[];
    /** Rows per page, keyed by `type:page`; a function may throw. */
    let pages: Record<string, unknown[] | (() => unknown)>;
    let totals: Record<string, unknown>;
    const repairPortal = jest.fn(async () => null);

    const row = (id: number) => ({
        id: String(id),
        name: `Title ${id}`,
        category_id: '3',
        added: '2026-01-01 00:00:00',
    });

    beforeEach(() => {
        localStorage.clear();
        db = new FakeCatalogDb();
        repairPortal.mockClear();
        requests = [];
        pages = {
            'vod:1': [row(1), row(2)],
            'vod:2': [row(3)],
            'series:1': [row(10)],
        };
        totals = { vod: 3, series: 1 };
        (window as unknown as { electron: unknown }).electron = {
            dbGetStalkerCatalogState: db.get,
            dbSaveStalkerCatalogPage: db.save,
            dbClearStalkerCatalog: db.clear,
        };
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: DataService,
                    useValue: {
                        sendIpcEvent: jest.fn(
                            async (
                                _channel: string,
                                payload: { params: Params }
                            ) => {
                                const { params } = payload;
                                requests.push(params);
                                const page =
                                    pages[`${params['type']}:${params['p']}`];
                                const data =
                                    typeof page === 'function' ? page() : page;
                                return {
                                    js: {
                                        data: data ?? [],
                                        total_items: totals[params['type']],
                                    },
                                };
                            }
                        ),
                    },
                },
                {
                    provide: StalkerSessionService,
                    useValue: {
                        ensureToken: jest.fn(async () => ({ token: null })),
                    },
                },
                {
                    provide: StalkerPortalRepairService,
                    useValue: {
                        waitForPendingRepair: async () => undefined,
                        applyOverride: <T>(playlist: T) => playlist,
                        shouldAttemptRepair: () => true,
                        repairPortal,
                    },
                },
            ],
        });
        service = TestBed.inject(StalkerCatalogSyncService);
        service.pacing = { wait: async () => undefined };
    });

    afterEach(() => {
        delete (window as unknown as { electron?: unknown }).electron;
    });

    it('does nothing without the database bridge', async () => {
        delete (window as unknown as { electron?: unknown }).electron;
        expect(service.isAvailable).toBe(false);
        await service.open(PLAYLIST);
        await service.start(PLAYLIST);
        expect(service.snapshot(PLAYLIST._id)).toBeNull();
        expect(requests).toEqual([]);
    });

    it('reports a source without a local copy and starts nothing on open', async () => {
        await service.open(PLAYLIST);
        await settle();
        expect(service.snapshot(PLAYLIST._id)).toEqual({
            types: [],
            activeType: null,
        });
        expect(requests).toEqual([]);
    });

    it('reads a resting copy again each time its source opens', async () => {
        await service.open(PLAYLIST);
        await service.open(PLAYLIST);
        expect(db.get).toHaveBeenCalledTimes(2);
    });

    it('copies movies, then series, one page at a time', async () => {
        await service.start(PLAYLIST);
        await settle(200);

        expect(requests.map((r) => `${r['type']}:${r['p']}`)).toEqual([
            'vod:1',
            'vod:2',
            'series:1',
        ]);
        expect(requests[0]).toMatchObject({
            action: 'get_ordered_list',
            category: '*',
            genre: '0',
            sortby: 'added',
        });
        expect(requests[2]['genre']).toBeUndefined();
        expect(service.snapshot(PLAYLIST._id)).toEqual({
            activeType: null,
            types: [
                expect.objectContaining({
                    type: 'vod',
                    status: 'complete',
                    stored: 3,
                    total: 3,
                }),
                expect.objectContaining({
                    type: 'series',
                    status: 'complete',
                    stored: 1,
                }),
            ],
        });
        expect(activePlaylistId()).toBeNull();
        const stored = db.writes.find((write) => write.items.length === 2);
        expect(stored?.items[0]).toEqual({
            providerId: '1',
            title: 'Title 1',
            categoryId: '3',
            added: '2026-01-01 00:00:00',
            payload: row(1),
        });
    });

    it('continues an interrupted crawl on the next visit', async () => {
        await db.save(PLAYLIST._id, {
            type: 'vod',
            status: 'running',
            run: 1,
            nextPage: 2,
            total: 3,
            items: [
                {
                    providerId: '1',
                    title: '',
                    categoryId: null,
                    added: null,
                    payload: {},
                },
                {
                    providerId: '2',
                    title: '',
                    categoryId: null,
                    added: null,
                    payload: {},
                },
            ],
        });
        await db.save(PLAYLIST._id, {
            type: 'series',
            status: 'queued',
            run: 1,
            nextPage: 1,
            total: null,
            items: [],
        });

        await service.open(PLAYLIST);
        await settle(200);

        expect(requests.map((r) => `${r['type']}:${r['p']}`)).toEqual([
            'vod:2',
            'series:1',
        ]);
        expect(
            service.snapshot(PLAYLIST._id)?.types.map((state) => state.status)
        ).toEqual(['complete', 'complete']);
    });

    it('reads a queued copy without resuming it when the caller was switched off', async () => {
        await db.save(PLAYLIST._id, {
            type: 'vod',
            status: 'queued',
            run: 1,
            nextPage: 1,
            total: null,
            items: [],
        });

        await service.open(PLAYLIST, () => false);
        await settle(200);

        expect(requests).toEqual([]);
        expect(service.snapshot(PLAYLIST._id)?.types[0].status).toBe('queued');
    });

    it('stops on a refusal and leaves the rest untouched', async () => {
        pages['vod:2'] = () => {
            throw new Error('HTTP Error 429: Too Many Requests');
        };
        await service.start(PLAYLIST);
        await settle(200);

        const types = service.snapshot(PLAYLIST._id)?.types ?? [];
        expect(types[0]).toMatchObject({
            status: 'refused',
            nextPage: 2,
            stored: 2,
        });
        // The refusal concerns the portal: series wait for the user too.
        expect(types[1].status).toBe('stopped');
        expect(requests.filter((r) => r['type'] === 'series')).toEqual([]);

        // Reopening the source must not hammer a portal that refused.
        requests.length = 0;
        await service.open(PLAYLIST);
        await settle(200);
        expect(requests).toEqual([]);
    });

    it('treats an authorization failure body as a refusal', async () => {
        pages['vod:1'] = () => 'Authorization failed.';
        const data = TestBed.inject(DataService) as unknown as {
            sendIpcEvent: jest.Mock;
        };
        data.sendIpcEvent.mockImplementationOnce(
            async () => 'Authorization failed.'
        );
        await service.start(PLAYLIST);
        await settle(200);
        expect(service.snapshot(PLAYLIST._id)?.types[0].status).toBe('refused');
    });

    it('reports a request cancelled by someone else as a failed page', async () => {
        pages['vod:2'] = () => {
            throw new DOMException('Request cancelled', 'AbortError');
        };
        await service.start(PLAYLIST);
        await settle(200);

        expect(
            service.snapshot(PLAYLIST._id)?.types.map((state) => state.status)
        ).toEqual(['failed', 'stopped']);
        expect(activePlaylistId()).toBeNull();
    });

    it('marks a page that keeps failing and can be continued by hand', async () => {
        let attempts = 0;
        pages['vod:2'] = () => {
            attempts++;
            if (attempts <= 2) throw new Error('socket hang up');
            return [row(3)];
        };
        await service.start(PLAYLIST);
        await settle(200);
        expect(service.snapshot(PLAYLIST._id)?.types[0]).toMatchObject({
            status: 'failed',
            nextPage: 2,
        });

        await service.start(PLAYLIST);
        await settle(200);
        expect(
            service.snapshot(PLAYLIST._id)?.types.map((state) => state.status)
        ).toEqual(['complete', 'complete']);
        expect(service.snapshot(PLAYLIST._id)?.types[0].run).toBe(1);
    });

    it('refreshes a finished copy as a new pass and drops removed titles', async () => {
        await service.start(PLAYLIST);
        await settle(200);
        pages = { 'vod:1': [row(1), row(4)], 'series:1': [row(10)] };
        totals = { vod: 2, series: 1 };

        await service.start(PLAYLIST);
        await settle(200);

        const [vod] = service.snapshot(PLAYLIST._id)?.types ?? [];
        expect(vod).toMatchObject({ status: 'complete', run: 2, stored: 2 });
        expect([...(db.ids.get('portal-1:vod')?.keys() ?? [])]).toEqual([
            '1',
            '4',
        ]);
    });

    describe('refresh of a finished copy', () => {
        const vodPagesAsked = () =>
            requests.filter((params) => params['type'] === 'vod').length;

        beforeEach(async () => {
            pages = {
                'vod:1': [row(6), row(5)],
                'vod:2': [row(4), row(3)],
                'vod:3': [row(2), row(1)],
                'series:1': [row(10)],
            };
            totals = { vod: 6, series: 1 };
            await service.start(PLAYLIST);
            await settle(300);
            requests.length = 0;
        });

        it('ends where the copy begins when only new titles came', async () => {
            pages = {
                'vod:1': [row(8), row(7)],
                'vod:2': [row(6), row(5)],
                'vod:3': [row(4), row(3)],
                'vod:4': [row(2), row(1)],
                'series:1': [row(10)],
            };
            totals = { vod: 8, series: 1 };

            await service.start(PLAYLIST);
            await settle(300);

            // The new page and two known ones: the fourth is never asked
            expect(vodPagesAsked()).toBe(3);
            const [vod] = service.snapshot(PLAYLIST._id)?.types ?? [];
            expect(vod).toMatchObject({
                status: 'complete',
                run: 2,
                nextPage: 1,
                loaded: 8,
                stored: 8,
            });
            // The first copy is not a check; its refresh reports the new.
            expect(
                TestBed.inject(StalkerCatalogChecksService).record('portal-1')
                    .last
            ).toMatchObject({
                outcome: 'complete',
                added: { vod: 2 },
                scheduled: false,
                seen: false,
            });
        });

        it('reports a refresh that the portal refused and keeps the copy', async () => {
            const checks = TestBed.inject(StalkerCatalogChecksService);
            pages['vod:1'] = () => {
                throw new Error('HTTP Error 429');
            };
            checks.expectScheduled('portal-1');

            await service.start(PLAYLIST);
            await settle(300);

            expect(checks.record('portal-1').last).toMatchObject({
                outcome: 'refused',
                added: {},
                scheduled: true,
            });
            expect(checks.checking()).toEqual([]);
            expect(db.ids.get('portal-1:vod')?.size).toBe(6);
        });

        it('ends early over a removed title and keeps it for the full pass', async () => {
            pages = {
                'vod:1': [row(6), row(5)],
                'vod:2': [row(4), row(3)],
                'vod:3': [row(2)],
                'series:1': [row(10)],
            };
            totals = { vod: 5, series: 1 };

            await service.start(PLAYLIST);
            await settle(300);

            const ids = db.ids.get('portal-1:vod');
            expect(ids?.has('6')).toBe(true);
            expect(ids?.has('1')).toBe(true);
            expect(db.writes.some((write) => write.keepUnseen === true)).toBe(
                true
            );
        });

        it('keeps the fixed pause and the full pass with the kill switch off', async () => {
            localStorage.setItem(
                STALKER_CATALOG_FAST_SYNC_KILL_SWITCH_KEY,
                'off'
            );
            try {
                await service.start(PLAYLIST);
                await settle(300);
            } finally {
                localStorage.removeItem(
                    STALKER_CATALOG_FAST_SYNC_KILL_SWITCH_KEY
                );
            }

            expect(vodPagesAsked()).toBe(3);
            expect(db.writes.some((write) => write.keepUnseen === true)).toBe(
                false
            );
        });

        it('reads to the end when the portal does not count its catalog', async () => {
            totals = { vod: '', series: 1 };

            await service.start(PLAYLIST);
            await settle(300);

            expect(vodPagesAsked()).toBeGreaterThanOrEqual(3);
            const [vod] = service.snapshot(PLAYLIST._id)?.types ?? [];
            expect(vod).toMatchObject({ status: 'complete', stored: 6 });
        });
    });

    it('stops on request and keeps the position', async () => {
        let release: () => void = () => undefined;
        service.pacing = {
            wait: (_ms, signal) =>
                new Promise<void>((resolve, reject) => {
                    release = resolve;
                    signal.addEventListener('abort', () =>
                        reject(new DOMException('Aborted', 'AbortError'))
                    );
                }),
        };
        await service.start(PLAYLIST);
        await settle(200);
        expect(activePlaylistId()).toBe(PLAYLIST._id);
        expect(service.snapshot(PLAYLIST._id)?.activeType).toBe('vod');

        await service.stop(PLAYLIST._id);
        await settle(200);
        release();

        expect(activePlaylistId()).toBeNull();
        expect(
            service.snapshot(PLAYLIST._id)?.types.map((state) => state.status)
        ).toEqual(['stopped', 'stopped']);
        expect(service.snapshot(PLAYLIST._id)?.types[0].nextPage).toBe(2);
        const count = requests.length;
        await service.open(PLAYLIST);
        await settle(200);
        expect(requests).toHaveLength(count);
    });

    it('runs a Continue pressed while the stopped crawl still waits for its request', async () => {
        let answer: (value: unknown) => void = () => undefined;
        const data = TestBed.inject(DataService) as unknown as {
            sendIpcEvent: jest.Mock;
        };
        const respond = data.sendIpcEvent.getMockImplementation() as (
            ...args: unknown[]
        ) => Promise<unknown>;
        data.sendIpcEvent.mockImplementationOnce(
            (...args: unknown[]) =>
                new Promise((resolve) => {
                    answer = () => resolve(respond(...args));
                })
        );
        await service.start(PLAYLIST);
        await settle(200);
        expect(requests).toEqual([]);

        await service.stop(PLAYLIST._id);
        await service.start(PLAYLIST);
        answer(undefined);
        await settle(400);

        expect(
            service.snapshot(PLAYLIST._id)?.types.map((state) => state.status)
        ).toEqual(['complete', 'complete']);
        expect(activePlaylistId()).toBeNull();
    });

    it('never starts a portal repair, which would probe a portal that refused', async () => {
        pages['vod:1'] = () => {
            throw new Error('HTTP Error 404: Not Found');
        };
        await service.start(PLAYLIST);
        await settle(200);

        expect(service.snapshot(PLAYLIST._id)?.types[0].status).toBe('failed');
        expect(repairPortal).not.toHaveBeenCalled();
    });

    it('does not take a blank total for the whole catalog', async () => {
        totals = { vod: '', series: 1 };
        await service.start(PLAYLIST);
        await settle(200);

        expect(requests.filter((r) => r['type'] === 'vod')).toHaveLength(3);
        expect(service.snapshot(PLAYLIST._id)?.types[0]).toMatchObject({
            status: 'complete',
            stored: 3,
        });
    });

    it('finishes a source that has no series', async () => {
        pages['series:1'] = [];
        totals = { vod: 3, series: 0 };
        await service.start(PLAYLIST);
        await settle(200);

        expect(service.snapshot(PLAYLIST._id)?.types[1]).toMatchObject({
            status: 'complete',
            stored: 0,
        });
    });

    it('stops every running and waiting source at once', async () => {
        service.pacing = {
            wait: (_ms, signal) =>
                new Promise<void>((_resolve, reject) => {
                    signal.addEventListener('abort', () =>
                        reject(new DOMException('Aborted', 'AbortError'))
                    );
                }),
        };
        await service.start(PLAYLIST);
        await service.start(OTHER);
        await settle(200);

        await service.stopAll();
        await settle(200);

        expect(activePlaylistId()).toBeNull();
        for (const playlist of [PLAYLIST, OTHER]) {
            expect(
                service.snapshot(playlist._id)?.types.map((s) => s.status)
            ).toEqual(['stopped', 'stopped']);
        }
    });

    it('cancels a start that is still writing its first state when everything stops', async () => {
        let release: () => void = () => undefined;
        const save = db.save;
        (window as unknown as { electron: Record<string, unknown> }).electron[
            'dbSaveStalkerCatalogPage'
        ] = async (...args: Parameters<typeof save>) => {
            await new Promise<void>((resolve) => (release = resolve));
            return save(...args);
        };

        const started = service.start(PLAYLIST);
        await settle(20);
        const stopping = service.stopAll();
        (window as unknown as { electron: Record<string, unknown> }).electron[
            'dbSaveStalkerCatalogPage'
        ] = save;
        release();
        await started;
        await stopping;
        await settle(200);

        expect(requests).toEqual([]);
        expect(activePlaylistId()).toBeNull();
        expect(
            service.snapshot(PLAYLIST._id)?.types.map((s) => s.status)
        ).toEqual(['stopped', 'stopped']);
    });

    it('does not recreate a copy removed while its start was still preparing', async () => {
        let release: () => void = () => undefined;
        const electron = (
            window as unknown as { electron: Record<string, unknown> }
        ).electron;
        const save = db.save;
        electron['dbSaveStalkerCatalogPage'] = async (
            ...args: Parameters<typeof save>
        ) => {
            await new Promise<void>((resolve) => (release = resolve));
            return save(...args);
        };

        const started = service.start(PLAYLIST);
        await settle(20);
        await service.start(PLAYLIST);
        await service.remove(PLAYLIST._id);
        electron['dbSaveStalkerCatalogPage'] = save;
        release();
        await started;
        await settle(200);

        expect(requests).toEqual([]);
        expect(service.snapshot(PLAYLIST._id)?.types).toEqual([]);
        expect(await db.get(PLAYLIST._id)).toEqual([]);
    });

    it('keeps the committed page when Stop lands during a page write', async () => {
        let release: () => void = () => undefined;
        const electron = (
            window as unknown as { electron: Record<string, unknown> }
        ).electron;
        const save = db.save;
        electron['dbSaveStalkerCatalogPage'] = async (
            ...args: Parameters<typeof save>
        ) => {
            if (args[1].items.length > 0) {
                electron['dbSaveStalkerCatalogPage'] = save;
                await new Promise<void>((resolve) => (release = resolve));
            }
            return save(...args);
        };

        await service.start(PLAYLIST);
        await settle(50);
        expect(requests.map((r) => `${r['type']}:${r['p']}`)).toEqual([
            'vod:1',
        ]);
        const stopped = service.stop(PLAYLIST._id);
        release();
        await stopped;
        await settle(200);
        expect(service.snapshot(PLAYLIST._id)?.types[0]).toMatchObject({
            status: 'stopped',
            nextPage: 2,
            stored: 2,
        });

        await service.start(PLAYLIST);
        await settle(200);

        expect(requests.map((r) => `${r['type']}:${r['p']}`)).toEqual([
            'vod:1',
            'vod:2',
            'series:1',
        ]);
        expect(
            service.snapshot(PLAYLIST._id)?.types.map((state) => state.stored)
        ).toEqual([3, 1]);
    });

    it('reads one source at a time and removes a copy', async () => {
        const waits: Array<() => void> = [];
        service.pacing = {
            wait: (_ms, signal) =>
                new Promise<void>((resolve, reject) => {
                    waits.push(resolve);
                    signal.addEventListener('abort', () =>
                        reject(new DOMException('Aborted', 'AbortError'))
                    );
                }),
        };
        await service.start(PLAYLIST);
        await service.start(OTHER);
        await settle(200);
        expect(activePlaylistId()).toBe(PLAYLIST._id);
        expect(requests).toHaveLength(1);

        await service.remove(PLAYLIST._id);
        await settle(200);

        expect(db.clear).toHaveBeenCalledWith(PLAYLIST._id);
        expect(service.snapshot(PLAYLIST._id)).toEqual({
            types: [],
            activeType: null,
        });
        expect(activePlaylistId()).toBe(OTHER._id);
    });

    it('marks the copy failed when a page cannot be stored', async () => {
        // Two queued writes open the copy; the third is the first page.
        db.save
            .mockImplementationOnce(db.save.getMockImplementation() as never)
            .mockImplementationOnce(db.save.getMockImplementation() as never)
            .mockResolvedValueOnce({ success: false, known: 0 });

        await service.start(PLAYLIST);
        await settle(200);

        expect(service.snapshot(PLAYLIST._id)?.types[0]).toMatchObject({
            status: 'failed',
            nextPage: 1,
            stored: 0,
        });
        expect(requests.filter((r) => r['type'] === 'series')).toEqual([]);
    });
});
