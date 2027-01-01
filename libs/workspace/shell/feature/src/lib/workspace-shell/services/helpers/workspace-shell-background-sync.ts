import type { StalkerCatalogTypeState } from '@iptvnator/shared/interfaces';
import type {
    CatalogSyncActivity,
    CatalogSyncJob,
    CatalogSyncView,
} from '@iptvnator/ui/components';
import type { TranslateFn } from './workspace-shell-search-labels';
import {
    buildStalkerCatalogSyncView,
    type StalkerCatalogSyncInput,
} from './workspace-shell-stalker-catalog-sync';

/** How a copy ended while its source was not on screen. */
export type BackgroundSyncEnding = 'done' | 'trouble';

const TROUBLE_TEXT: readonly [StalkerCatalogTypeState['status'], string][] = [
    ['refused', 'WORKSPACE.SHELL.CATALOG_SYNC_LOCAL_REFUSED'],
    ['failed', 'WORKSPACE.SHELL.CATALOG_SYNC_LOCAL_FAILED'],
];

export function isStalkerCopyInProgress(
    types: readonly StalkerCatalogTypeState[]
): boolean {
    return types.some(
        (state) => state.status === 'queued' || state.status === 'running'
    );
}

/** `null` for an ending that needs no word: stopped by hand, or removed. */
export function stalkerCopyEnding(
    types: readonly StalkerCatalogTypeState[]
): BackgroundSyncEnding | null {
    if (types.some((state) => TROUBLE_TEXT.some(([s]) => s === state.status))) {
        return 'trouble';
    }
    return types.length > 0 &&
        types.every((state) => state.status === 'complete')
        ? 'done'
        : null;
}

export interface BackgroundSyncJobInput extends StalkerCatalogSyncInput {
    playlistId: string;
    ending: BackgroundSyncEnding | null;
    /** The source being read now; a waiting one starts after it. */
    runningTitle: string | null;
    /** What a check found; a first copy says that it was saved. */
    doneDetail?: string;
}

/** One line of the panel for the local copy of a Stalker source. */
export function buildStalkerBackgroundJob(
    input: BackgroundSyncJobInput
): CatalogSyncJob {
    const { translate } = input;
    const job = { id: input.playlistId, title: input.sourceTitle };
    const tag = 'Stalker';
    if (input.ending === 'done') {
        return {
            ...job,
            tag,
            state: 'done',
            percent: 100,
            detail:
                input.doneDetail ??
                translate('WORKSPACE.SHELL.CATALOG_SYNC_LOCAL_SAVED'),
        };
    }
    if (input.ending === 'trouble') {
        const text = TROUBLE_TEXT.find(([status]) =>
            input.types.some((state) => state.status === status)
        );
        return {
            ...job,
            tag,
            state: 'trouble',
            percent: null,
            detail: text ? translate(text[1]) : '',
        };
    }
    const stopLabel = translate('WORKSPACE.SHELL.CATALOG_SYNC_STOP_SOURCE', {
        name: input.sourceTitle,
    });
    const view = buildStalkerCatalogSyncView(input);
    const row = view.rows.find((candidate) => candidate.state === 'running');
    if (!input.activeType || !row) {
        return {
            ...job,
            tag,
            state: 'queued',
            percent: null,
            detail: input.runningTitle
                ? translate('WORKSPACE.SHELL.CATALOG_SYNC_WAITING_FOR', {
                      name: input.runningTitle,
                  })
                : translate('WORKSPACE.SHELL.CATALOG_SYNC_QUEUED'),
            stopLabel,
        };
    }
    return {
        ...job,
        tag,
        state: 'running',
        percent: view.percent,
        detail: `${row.label} · ${row.detail}`,
        stopLabel,
    };
}

function activityOf(
    view: CatalogSyncView | null,
    jobs: readonly CatalogSyncJob[]
): CatalogSyncActivity {
    const ownState = view ? (view.state ?? 'syncing') : 'idle';
    const running = jobs.filter((job) => job.state === 'running');
    const waiting = jobs.filter((job) => job.state === 'queued');
    const percents = [
        ...(ownState === 'syncing' ? [view?.percent ?? null] : []),
        ...running.map((job) => job.percent),
    ];
    const count = percents.length + waiting.length;
    if (count === 0) {
        const isDone =
            ownState === 'done' || jobs.some((job) => job.state === 'done');
        return { state: isDone ? 'done' : 'idle', percent: null, count };
    }
    const known = percents.filter((percent) => percent !== null);
    return {
        state: 'syncing',
        percent:
            known.length > 0
                ? Math.round(
                      known.reduce((sum, percent) => sum + percent, 0) /
                          percents.length
                  )
                : null,
        count,
    };
}

/**
 * Adds the syncs of other sources to the header button. With no source of
 * its own on screen the button exists for them alone.
 */
export function withBackgroundSync(
    view: CatalogSyncView | null,
    jobs: readonly CatalogSyncJob[],
    translate: TranslateFn
): CatalogSyncView | null {
    if (jobs.length === 0) {
        return view;
    }
    const activity = activityOf(view, jobs);
    const shared = {
        jobs,
        activity,
        attention:
            view?.attention || jobs.some((job) => job.state === 'trouble'),
        stopAllLabel:
            activity.count > 1
                ? translate('WORKSPACE.SHELL.CATALOG_SYNC_STOP_ALL')
                : undefined,
    };
    // The button draws the overall progress, so its name tells the same.
    const syncingLabel =
        activity.state === 'syncing' && activity.percent !== null
            ? translate('WORKSPACE.SHELL.CATALOG_SYNC_ARIA', {
                  percent: activity.percent,
              })
            : null;
    if (view) {
        return {
            ...view,
            ...shared,
            ariaLabel: syncingLabel ?? view.ariaLabel,
            jobsTitle: translate('WORKSPACE.SHELL.CATALOG_SYNC_OTHER_SOURCES'),
        };
    }
    const title = translate('WORKSPACE.SHELL.CATALOG_SYNC_BACKGROUND_TITLE');
    return {
        state: activity.state,
        title,
        status: '',
        ariaLabel: syncingLabel ?? title,
        percent: activity.percent,
        rows: [],
        ...shared,
    };
}
