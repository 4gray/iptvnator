import {
    buildXtreamCatalogSyncView,
    XtreamCatalogSyncInput,
} from './workspace-shell-catalog-sync';

function input(
    overrides: Partial<XtreamCatalogSyncInput> = {}
): XtreamCatalogSyncInput {
    return {
        enabledTypes: undefined,
        loadStates: { vod: 'ready', live: 'loading', series: 'loading' },
        activeType: 'live',
        current: 50,
        total: 200,
        cancelling: false,
        canCancel: true,
        sectionsOpen: true,
        translate: (key, params) =>
            params ? `${key} ${JSON.stringify(params)}` : key,
        formatNumber: (value) => String(value),
        ...overrides,
    };
}

describe('buildXtreamCatalogSyncView', () => {
    it('never counts past the announced total', () => {
        // The saved count can briefly run ahead of the total.
        const view = buildXtreamCatalogSyncView(
            input({ current: 250, total: 200 })
        );

        expect(view?.rows[1].detail).toBe(
            'WORKSPACE.SHELL.CATALOG_SYNC_COUNT {"current":"200","total":"200"}'
        );
        expect(view?.rows[1].percent).toBe(100);
    });

    it('calls a stored type saved while a refresh keeps sections closed', () => {
        expect(buildXtreamCatalogSyncView(input())?.rows[0].detail).toBe(
            'WORKSPACE.SHELL.CATALOG_SYNC_DONE'
        );

        const refreshing = buildXtreamCatalogSyncView(
            input({ sectionsOpen: false })
        );
        expect(refreshing?.rows[0].detail).toBe(
            'WORKSPACE.SHELL.CATALOG_SYNC_SAVED'
        );
        expect(refreshing?.status).toBe(
            'WORKSPACE.SHELL.CATALOG_SYNC_STATUS_REFRESH'
        );
    });
});
