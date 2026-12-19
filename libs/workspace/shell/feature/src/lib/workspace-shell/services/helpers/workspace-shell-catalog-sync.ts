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
    /** False after a refresh: every section waits for the whole sync. */
    sectionsOpen: boolean;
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
            // After a refresh the section stays closed until the whole
            // sync ends, so its type is saved, not yet "done" for the user.
            detail: translate(
                input.sectionsOpen
                    ? 'WORKSPACE.SHELL.CATALOG_SYNC_DONE'
                    : 'WORKSPACE.SHELL.CATALOG_SYNC_SAVED'
            ),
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
        // The saved count can briefly run ahead of the announced total.
        percent: hasTotal
            ? Math.min(100, (input.current / input.total) * 100)
            : null,
        detail: hasTotal
            ? translate('WORKSPACE.SHELL.CATALOG_SYNC_COUNT', {
                  current: input.formatNumber(
                      Math.min(input.current, input.total)
                  ),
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
        status: translate(
            input.sectionsOpen
                ? 'WORKSPACE.SHELL.CATALOG_SYNC_STATUS'
                : 'WORKSPACE.SHELL.CATALOG_SYNC_STATUS_REFRESH'
        ),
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

export interface XtreamCatalogIdleInput {
    /** `done` right after a sync has finished, `idle` otherwise. */
    state: 'idle' | 'done';
    sourceTitle: string;
    /** Already formatted time of the last sync, if it is known. */
    updatedAt: string | null;
    /** Persisted `xtreamContentTypes`; `undefined` enables every type. */
    enabledTypes: unknown;
    counts: Record<CatalogSyncType, number>;
    canRefresh: boolean;
    translate: TranslateFn;
    formatNumber: (value: number) => string;
}

/**
 * The resting state of the header sync button: what the saved catalog
 * holds and when it was synced, with Refresh as its action.
 */
export function buildXtreamCatalogIdleView(
    input: XtreamCatalogIdleInput
): CatalogSyncView {
    const { translate } = input;
    const enabledTypes = normalizeXtreamContentTypes(input.enabledTypes);
    return {
        state: input.state,
        title: input.sourceTitle,
        status: input.updatedAt
            ? translate('WORKSPACE.SHELL.CATALOG_SYNC_UPDATED', {
                  time: input.updatedAt,
              })
            : '',
        ariaLabel: translate('WORKSPACE.SHELL.CATALOG_SYNC_BUTTON'),
        percent: 100,
        rows: CATALOG_SYNC_TYPES.filter((type) =>
            enabledTypes.includes(type === 'vod' ? 'movie' : type)
        ).map((type) => ({
            id: type,
            label: buildXtreamImportTypeLabel(type, translate),
            state: 'done',
            percent: 100,
            detail: input.formatNumber(input.counts[type]),
        })),
        actionLabel: translate('HOME.PLAYLISTS.REFRESH'),
        actionDisabled: !input.canRefresh,
    };
}
