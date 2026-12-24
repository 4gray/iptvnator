import type {
    StalkerCatalogStatus,
    StalkerCatalogType,
    StalkerCatalogTypeState,
} from '@iptvnator/shared/interfaces';
import type { CatalogSyncRow, CatalogSyncView } from '@iptvnator/ui/components';
import { buildXtreamImportTypeLabel } from './workspace-shell-import-labels';
import type { TranslateFn } from './workspace-shell-search-labels';

/** A crawl owns these; every other status rests until the user acts. */
const IN_PROGRESS: readonly StalkerCatalogStatus[] = ['queued', 'running'];
/** What the resting panel explains first when types ended differently. */
const TROUBLE: readonly [StalkerCatalogStatus, string][] = [
    ['refused', 'WORKSPACE.SHELL.CATALOG_SYNC_LOCAL_REFUSED'],
    ['failed', 'WORKSPACE.SHELL.CATALOG_SYNC_LOCAL_FAILED'],
    ['stopped', 'WORKSPACE.SHELL.CATALOG_SYNC_LOCAL_STOPPED'],
];

export interface StalkerCatalogSyncInput {
    /** Empty while the source keeps no local copy. */
    types: readonly StalkerCatalogTypeState[];
    /** The type being read right now; `null` when this source is not read. */
    activeType: StalkerCatalogType | null;
    sourceTitle: string;
    /** Formats the ISO time a pass ended. */
    formatTime: (iso: string) => string;
    translate: TranslateFn;
    formatNumber: (value: number) => string;
}

function progressRow(
    state: StalkerCatalogTypeState,
    input: StalkerCatalogSyncInput
): CatalogSyncRow {
    const { translate, formatNumber } = input;
    const label = buildXtreamImportTypeLabel(state.type, translate);
    if (state.status === 'complete') {
        return {
            id: state.type,
            label,
            state: 'done',
            percent: 100,
            detail: formatNumber(state.stored),
        };
    }
    if (state.type !== input.activeType) {
        return {
            id: state.type,
            label,
            state: 'queued',
            percent: null,
            detail: translate('WORKSPACE.SHELL.CATALOG_SYNC_QUEUED'),
        };
    }
    const total = state.total ?? 0;
    return {
        id: state.type,
        label,
        state: 'running',
        percent: total > 0 ? Math.min(100, (state.loaded / total) * 100) : null,
        detail:
            total > 0
                ? translate('WORKSPACE.SHELL.CATALOG_SYNC_COUNT', {
                      current: formatNumber(Math.min(state.loaded, total)),
                      total: formatNumber(total),
                  })
                : translate('WORKSPACE.SHELL.CATALOG_SYNC_LOADING'),
    };
}

function restingRow(
    state: StalkerCatalogTypeState,
    input: StalkerCatalogSyncInput
): CatalogSyncRow {
    const { translate, formatNumber } = input;
    const total = state.total ?? 0;
    const isComplete = state.status === 'complete';
    let detail = formatNumber(state.stored);
    if (!isComplete && total > state.loaded) {
        detail = translate('WORKSPACE.SHELL.CATALOG_SYNC_COUNT', {
            current: formatNumber(state.loaded),
            total: formatNumber(total),
        });
    } else if (!isComplete && state.stored === 0) {
        // Never reached: a bare "0" would read as an empty catalog.
        detail = translate('WORKSPACE.SHELL.CATALOG_SYNC_QUEUED');
    }
    return {
        id: state.type,
        label: buildXtreamImportTypeLabel(state.type, translate),
        state: 'done',
        percent: 100,
        detail,
    };
}

/**
 * The header sync button of a Stalker source: an offer to keep a local
 * copy, the progress of the slow crawl that makes it, or what it holds.
 */
export function buildStalkerCatalogSyncView(
    input: StalkerCatalogSyncInput
): CatalogSyncView {
    const { translate, types } = input;
    const ariaLabel = translate('WORKSPACE.SHELL.CATALOG_SYNC_BUTTON');
    if (types.length === 0) {
        return {
            state: 'idle',
            title: input.sourceTitle,
            status: translate('WORKSPACE.SHELL.CATALOG_SYNC_LOCAL_OFF'),
            ariaLabel,
            percent: 100,
            rows: [],
            actionLabel: translate('WORKSPACE.SHELL.CATALOG_SYNC_LOCAL_START'),
        };
    }

    if (types.some((state) => IN_PROGRESS.includes(state.status))) {
        const rows = types.map((state) => progressRow(state, input));
        const percent = Math.round(
            rows.reduce((sum, row) => sum + (row.percent ?? 0), 0) / rows.length
        );
        return {
            title: translate('WORKSPACE.SHELL.CATALOG_SYNC_TITLE'),
            // Queued behind the crawl of another source: one at a time.
            status: translate(
                input.activeType
                    ? 'WORKSPACE.SHELL.CATALOG_SYNC_LOCAL_STATUS'
                    : 'WORKSPACE.SHELL.CATALOG_SYNC_LOCAL_WAITING'
            ),
            ariaLabel: translate('WORKSPACE.SHELL.CATALOG_SYNC_ARIA', {
                percent,
            }),
            percent,
            rows,
            actionLabel: translate('WORKSPACE.SHELL.XTREAM_IMPORT_CANCEL'),
        };
    }

    const trouble = TROUBLE.find(([status]) =>
        types.some((state) => state.status === status)
    );
    const completedAt = types
        // A refresh that ended early leaves the time of the last full pass
        .map((state) =>
            state.status === 'complete'
                ? (state.checkedAt ?? state.completedAt)
                : state.completedAt
        )
        .filter((time): time is string => !!time)
        .sort()
        .pop();
    return {
        state: 'idle',
        title: input.sourceTitle,
        status: trouble
            ? translate(trouble[1])
            : completedAt
              ? translate('WORKSPACE.SHELL.CATALOG_SYNC_UPDATED', {
                    time: input.formatTime(completedAt),
                })
              : '',
        ariaLabel,
        percent: 100,
        rows: types.map((state) => restingRow(state, input)),
        actionLabel: translate(
            trouble
                ? 'WORKSPACE.SHELL.CATALOG_SYNC_LOCAL_CONTINUE'
                : 'HOME.PLAYLISTS.REFRESH'
        ),
        secondaryActionLabel: translate(
            'WORKSPACE.SHELL.CATALOG_SYNC_LOCAL_REMOVE'
        ),
    };
}

/** What the primary action of the view above does. */
export function stalkerCatalogSyncPrimaryAction(
    types: readonly StalkerCatalogTypeState[]
): 'start' | 'stop' {
    return types.some((state) => IN_PROGRESS.includes(state.status))
        ? 'stop'
        : 'start';
}
