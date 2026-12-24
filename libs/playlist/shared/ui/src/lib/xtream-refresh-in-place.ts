import { effect, type Injector, untracked } from '@angular/core';
import type { Router } from '@angular/router';
import type { Store } from '@ngrx/store';
import { PlaylistActions } from '@iptvnator/m3u-state';
import type { DatabaseService, DbOperationEvent } from '@iptvnator/services';
import {
    XtreamCatalogEmptiedError,
    XtreamSelectedCatalogRefreshService,
} from '@iptvnator/services/xtream-catalog-refresh';
import {
    getXtreamContentRoute,
    normalizeXtreamContentTypes,
    type PlaylistMeta,
} from '@iptvnator/shared/interfaces';

/** `operation` of the progress events an in-place refresh reports. */
export const XTREAM_REFRESH_IN_PLACE_OPERATION = 'xtream-refresh-in-place';

/** `incomplete`: a write failed after the old catalog was removed. */
export type XtreamInPlaceRefreshOutcome =
    'refreshed' | 'emptied' | 'failed' | 'incomplete';

export interface XtreamInPlaceRefreshDeps {
    injector: Injector;
    database: Pick<
        DatabaseService,
        'getXtreamImportStatus' | 'updateXtreamPlaylistDetails'
    >;
    router: Pick<Router, 'navigate' | 'url'>;
    store: Pick<Store, 'dispatch'>;
    /** User data parked by a replacement that began and did not finish. */
    hasPendingRestore(): boolean;
    report(event: DbOperationEvent): void;
    /** Releases the caller's hold right before the refresh takes its own. */
    handOver(): void;
    onError(error: unknown): void;
}

/**
 * Downloads the selected catalogs first and replaces the saved ones only
 * when every download succeeded, so a source that does not answer keeps its
 * catalog. Opens the source afterwards when the user is still where the
 * refresh was started.
 */
export async function refreshXtreamCatalogInPlace(
    deps: XtreamInPlaceRefreshDeps,
    item: PlaylistMeta
): Promise<XtreamInPlaceRefreshOutcome> {
    const refresh = deps.injector.get(XtreamSelectedCatalogRefreshService);
    const types = normalizeXtreamContentTypes(item.xtreamContentTypes);
    const startUrl = deps.router.url;
    const before = await readStatuses(deps, item, types);
    const watcher = effect(
        () => {
            const progress = refresh.progress();
            if (progress?.playlistId !== item._id) return;
            untracked(() =>
                deps.report({
                    operation: XTREAM_REFRESH_IN_PLACE_OPERATION,
                    playlistId: item._id,
                    status: 'progress',
                    phase: progress.phase,
                    current: progress.current,
                    total: progress.total,
                })
            );
        },
        { injector: deps.injector }
    );

    let outcome: XtreamInPlaceRefreshOutcome = 'refreshed';
    try {
        deps.handOver();
        await refresh.refreshSaved(item, types);
    } catch (error) {
        deps.onError(error);
        outcome =
            error instanceof XtreamCatalogEmptiedError ? 'emptied' : 'failed';
    } finally {
        watcher.destroy();
    }

    if (
        outcome !== 'refreshed' &&
        !deps.hasPendingRestore() &&
        before !== null &&
        before === (await readStatuses(deps, item, types))
    )
        return outcome;

    // Refreshed, or it failed after the replacement began: open views reload
    // from the new date, which also imports an incomplete type again and
    // replays the parked user data.
    if (outcome !== 'refreshed') outcome = 'incomplete';
    const updateDate = Date.now();
    await deps.database.updateXtreamPlaylistDetails({
        id: item._id,
        updateDate,
    });
    deps.store.dispatch(
        PlaylistActions.updatePlaylistMeta({
            playlist: { ...item, updateDate },
        })
    );
    const sourceUrl = `/workspace/xtreams/${item._id}`;
    if (deps.router.url === startUrl && !startUrl.startsWith(sourceUrl)) {
        const section = getXtreamContentRoute(item.xtreamContentTypes);
        await deps.router.navigate([
            '/workspace',
            'xtreams',
            item._id,
            ...(section ? [section] : []),
        ]);
    }
    return outcome;
}

/** The import status of every type as one comparable string. */
async function readStatuses(
    deps: XtreamInPlaceRefreshDeps,
    item: PlaylistMeta,
    types: ReturnType<typeof normalizeXtreamContentTypes>
): Promise<string | null> {
    try {
        const statuses: string[] = [];
        for (const type of types)
            statuses.push(
                await deps.database.getXtreamImportStatus(item._id, type)
            );
        return statuses.join();
    } catch {
        return null;
    }
}
