import { normalizeXtreamContentTypes } from '@iptvnator/shared/interfaces';
import type { CatalogSyncRow, CatalogSyncView } from '@iptvnator/ui/components';
import { buildXtreamImportTypeLabel } from './workspace-shell-import-labels';
import type { TranslateFn } from './workspace-shell-search-labels';

/** Sidebar order. */
const CATALOG_SYNC_TYPES = ['vod', 'live', 'series'] as const;
export type CatalogSyncType = (typeof CATALOG_SYNC_TYPES)[number];

export function toCatalogSyncType(section: unknown): CatalogSyncType | null {
    return CATALOG_SYNC_TYPES.find((type) => type === section) ?? null;
}

export interface XtreamCatalogSyncInput {
    /** Persisted `xtreamContentTypes`; `undefined` enables every type. */
    enabledTypes: unknown;
    loadStates: Record<CatalogSyncType, string>;
    activeType: string | null;
    current: number;
    total: number;
    cancelling: boolean;
    canCancel: boolean;
    translate: TranslateFn;
    formatNumber: (value: number) => string;
}

function buildRow(
    type: CatalogSyncType,
    input: XtreamCatalogSyncInput
): CatalogSyncRow {
    const { translate } = input;
    const label = buildXtreamImportTypeLabel(type, translate);
    if (input.loadStates[type] === 'ready') {
        return {
            id: type,
            label,
            state: 'done',
            percent: 100,
            detail: translate('WORKSPACE.SHELL.CATALOG_SYNC_DONE'),
        };
    }
    if (type !== input.activeType) {
        return {
            id: type,
            label,
            state: 'queued',
            percent: null,
            detail: translate('WORKSPACE.SHELL.CATALOG_SYNC_QUEUED'),
        };
    }
    const hasTotal = input.total > 0;
    return {
        id: type,
        label,
        state: 'running',
        percent: hasTotal ? (input.current / input.total) * 100 : null,
        detail: hasTotal
            ? translate('WORKSPACE.SHELL.CATALOG_SYNC_COUNT', {
                  current: input.formatNumber(input.current),
                  total: input.formatNumber(input.total),
              })
            : translate('WORKSPACE.SHELL.CATALOG_SYNC_LOADING'),
    };
}

/** One row per enabled content type; `null` when the source loads none. */
export function buildXtreamCatalogSyncView(
    input: XtreamCatalogSyncInput
): CatalogSyncView | null {
    const enabledTypes = normalizeXtreamContentTypes(input.enabledTypes);
    const rows = CATALOG_SYNC_TYPES.filter((type) =>
        enabledTypes.includes(type === 'vod' ? 'movie' : type)
    ).map((type) => buildRow(type, input));
    if (rows.length === 0) {
        return null;
    }

    const percent = Math.round(
        rows.reduce(
            (sum, row) =>
                sum + (row.state === 'done' ? 100 : (row.percent ?? 0)),
            0
        ) / rows.length
    );
    const { translate } = input;
    return {
        title: translate('WORKSPACE.SHELL.CATALOG_SYNC_TITLE'),
        status: translate('WORKSPACE.SHELL.CATALOG_SYNC_STATUS'),
        ariaLabel: translate('WORKSPACE.SHELL.CATALOG_SYNC_ARIA', { percent }),
        percent,
        rows,
        // The browser build cannot stop an import, so it gets no action; a
        // stop already in progress keeps its disabled button.
        ...(input.canCancel || input.cancelling
            ? {
                  actionLabel: translate(
                      input.cancelling
                          ? 'WORKSPACE.SHELL.XTREAM_IMPORT_CANCELLING'
                          : 'WORKSPACE.SHELL.XTREAM_IMPORT_CANCEL'
                  ),
                  actionDisabled: !input.canCancel,
              }
            : {}),
    };
}
