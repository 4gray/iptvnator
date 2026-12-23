import type { StalkerCatalogTypeState } from '@iptvnator/shared/interfaces';
import {
    buildStalkerCatalogSyncView,
    stalkerCatalogSyncPrimaryAction,
    type StalkerCatalogSyncInput,
} from './workspace-shell-stalker-catalog-sync';

const state = (
    overrides: Partial<StalkerCatalogTypeState> = {}
): StalkerCatalogTypeState => ({
    type: 'vod',
    status: 'running',
    run: 1,
    nextPage: 3,
    total: 200,
    loaded: 50,
    stored: 50,
    completedAt: null,
    ...overrides,
});

const input = (
    overrides: Partial<StalkerCatalogSyncInput> = {}
): StalkerCatalogSyncInput => ({
    types: [],
    activeType: null,
    sourceTitle: 'Demo Portal',
    formatTime: (iso) => `at ${iso}`,
    translate: (key, params) =>
        params ? `${key} ${JSON.stringify(params)}` : key,
    formatNumber: (value) => `#${value}`,
    ...overrides,
});

describe('buildStalkerCatalogSyncView', () => {
    it('offers a local copy to a source that keeps none', () => {
        const view = buildStalkerCatalogSyncView(input());

        expect(view).toMatchObject({
            state: 'idle',
            title: 'Demo Portal',
            status: 'WORKSPACE.SHELL.CATALOG_SYNC_LOCAL_OFF',
            rows: [],
            actionLabel: 'WORKSPACE.SHELL.CATALOG_SYNC_LOCAL_START',
        });
        expect(view.secondaryActionLabel).toBeUndefined();
        expect(stalkerCatalogSyncPrimaryAction([])).toBe('start');
    });

    it('shows the crawl per content type with Stop', () => {
        const types = [
            state(),
            state({ type: 'series', status: 'queued', total: null, loaded: 0 }),
        ];
        const view = buildStalkerCatalogSyncView(
            input({ types, activeType: 'vod' })
        );

        expect(view.state).toBeUndefined();
        expect(view.status).toBe('WORKSPACE.SHELL.CATALOG_SYNC_LOCAL_STATUS');
        expect(view.percent).toBe(13);
        expect(view.rows).toEqual([
            {
                id: 'vod',
                label: 'WORKSPACE.SHELL.RAIL_MOVIES',
                state: 'running',
                percent: 25,
                detail: 'WORKSPACE.SHELL.CATALOG_SYNC_COUNT {"current":"#50","total":"#200"}',
            },
            {
                id: 'series',
                label: 'WORKSPACE.SHELL.RAIL_SERIES',
                state: 'queued',
                percent: null,
                detail: 'WORKSPACE.SHELL.CATALOG_SYNC_QUEUED',
            },
        ]);
        expect(view.actionLabel).toBe('WORKSPACE.SHELL.XTREAM_IMPORT_CANCEL');
        expect(stalkerCatalogSyncPrimaryAction(types)).toBe('stop');
    });

    it('never counts past the total and copes with an unknown one', () => {
        const over = buildStalkerCatalogSyncView(
            input({
                types: [state({ loaded: 250 })],
                activeType: 'vod',
            })
        );
        expect(over.rows[0]).toMatchObject({
            percent: 100,
            detail: 'WORKSPACE.SHELL.CATALOG_SYNC_COUNT {"current":"#200","total":"#200"}',
        });

        const unknown = buildStalkerCatalogSyncView(
            input({ types: [state({ total: null })], activeType: 'vod' })
        );
        expect(unknown.rows[0]).toMatchObject({
            percent: null,
            detail: 'WORKSPACE.SHELL.CATALOG_SYNC_LOADING',
        });
    });

    it('says when the source waits behind another one', () => {
        const view = buildStalkerCatalogSyncView(
            input({
                types: [
                    state({ status: 'complete', stored: 200 }),
                    state({ type: 'series', status: 'queued' }),
                ],
            })
        );

        expect(view.status).toBe('WORKSPACE.SHELL.CATALOG_SYNC_LOCAL_WAITING');
        expect(view.rows[0]).toMatchObject({ state: 'done', detail: '#200' });
        expect(view.rows[1].state).toBe('queued');
    });

    it('rests on a finished copy with Refresh and Remove', () => {
        const types = [
            state({
                status: 'complete',
                stored: 200,
                loaded: 200,
                completedAt: '2026-01-02T10:00:00.000Z',
            }),
            state({
                type: 'series',
                status: 'complete',
                stored: 30,
                loaded: 30,
                total: 30,
                completedAt: '2026-01-02T10:05:00.000Z',
            }),
        ];
        const view = buildStalkerCatalogSyncView(input({ types }));

        expect(view).toMatchObject({
            state: 'idle',
            title: 'Demo Portal',
            status: 'WORKSPACE.SHELL.CATALOG_SYNC_UPDATED {"time":"at 2026-01-02T10:05:00.000Z"}',
            actionLabel: 'HOME.PLAYLISTS.REFRESH',
            secondaryActionLabel: 'WORKSPACE.SHELL.CATALOG_SYNC_LOCAL_REMOVE',
        });
        expect(view.rows.map((row) => row.detail)).toEqual(['#200', '#30']);
        expect(stalkerCatalogSyncPrimaryAction(types)).toBe('start');
    });

    it('dates a finished copy by its last refresh, not its last full pass', () => {
        const types = [
            state({
                status: 'complete',
                completedAt: '2026-01-02T10:00:00.000Z',
                checkedAt: '2026-01-04T08:00:00.000Z',
            }),
            // Stopped mid-refresh: its state change is not a finished refresh
            state({
                type: 'series',
                status: 'stopped',
                completedAt: '2026-01-02T10:05:00.000Z',
                checkedAt: '2026-01-05T09:00:00.000Z',
            }),
        ];

        expect(buildStalkerCatalogSyncView(input({ types })).status).toBe(
            'WORKSPACE.SHELL.CATALOG_SYNC_UPDATED {"time":"at 2026-01-04T08:00:00.000Z"}'
        );
    });

    it.each([
        ['refused', 'WORKSPACE.SHELL.CATALOG_SYNC_LOCAL_REFUSED'],
        ['failed', 'WORKSPACE.SHELL.CATALOG_SYNC_LOCAL_FAILED'],
        ['stopped', 'WORKSPACE.SHELL.CATALOG_SYNC_LOCAL_STOPPED'],
    ] as const)('explains a %s copy and offers Continue', (status, key) => {
        const view = buildStalkerCatalogSyncView(
            input({
                types: [
                    state({ status }),
                    state({
                        type: 'series',
                        status: 'stopped',
                        total: null,
                        loaded: 0,
                        stored: 0,
                    }),
                ],
            })
        );

        expect(view.status).toBe(key);
        expect(view.actionLabel).toBe(
            'WORKSPACE.SHELL.CATALOG_SYNC_LOCAL_CONTINUE'
        );
        expect(view.rows.map((row) => row.detail)).toEqual([
            'WORKSPACE.SHELL.CATALOG_SYNC_COUNT {"current":"#50","total":"#200"}',
            'WORKSPACE.SHELL.CATALOG_SYNC_QUEUED',
        ]);
    });

    it('leaves the status empty when no pass has ended yet', () => {
        expect(
            buildStalkerCatalogSyncView(
                input({ types: [state({ status: 'complete' })] })
            ).status
        ).toBe('');
    });
});
