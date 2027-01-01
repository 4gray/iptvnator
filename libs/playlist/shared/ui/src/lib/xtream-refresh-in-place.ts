import { effect, type Injector, untracked } from '@angular/core';
import type { Router } from '@angular/router';
import type { Store } from '@ngrx/store';
import { PlaylistActions } from '@iptvnator/m3u-state';
import type { DatabaseService, DbOperationEvent } from '@iptvnator/services';
import { XtreamSelectedCatalogRefreshService } from '@iptvnator/services/xtream-catalog-refresh';
import {
    getXtreamContentRoute,
    normalizeXtreamContentTypes,
    type PlaylistMeta,
} from '@iptvnator/shared/interfaces';
import { XtreamCatalogFingerprints } from './xtream-catalog-fingerprint';

/** `operation` of the progress events an in-place refresh reports. */
const XTREAM_REFRESH_IN_PLACE_OPERATION = 'xtream-refresh-in-place';

/** `incomplete`: a write failed after the old catalog was removed. */
export type XtreamInPlaceRefreshOutcome =
    'refreshed' | 'emptied' | 'failed' | 'incomplete';

export interface XtreamInPlaceRefreshDeps {
    injector: Injector;
    database: Pick<
        DatabaseService,
        | 'getXtreamImportStatus'
        | 'hasXtreamContent'
        | 'readAppState'
        | 'setAppState'
        | 'updateXtreamPlaylistDetails'
    >;
    router: Pick<Router, 'navigate' | 'url'>;
    store: Pick<Store, 'dispatch'>;
    /** User data parked by a replacement that began and did not finish. */
    hasPendingRestore(): boolean;
    report(event: DbOperationEvent): void;
    /** Activity holds the caller and its reporter keep on the source. */
    ownHolds(): number;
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
    // The source returned what is already saved: nothing was replaced.
    let unchanged = false;
    const fingerprints = new XtreamCatalogFingerprints(deps.database, item._id);
    try {
        // An empty answer for a saved type is how panels report an expired
        // or blocked account: it must not replace the catalog.
        const isSaved = (type: (typeof types)[number]) =>
            deps.database.hasXtreamContent(item._id, type);
        await refresh.refresh(
            item,
            types,
            undefined,
            {
                isSaved,
                isUnchanged: (catalogs) => fingerprints.isUnchanged(catalogs),
            },
            deps.ownHolds()
        );
        await fingerprints.store();
    } catch (error) {
        const name = (error as Error | null)?.name;
        unchanged = name === 'XtreamCatalogUnchangedError';
        if (!unchanged) {
            deps.onError(error);
            outcome =
                name === 'XtreamCatalogEmptiedError' ? 'emptied' : 'failed';
        }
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
    if (deps.router.url === startUrl) {
        const target = routeAfterRefresh(item, startUrl, unchanged);
        if (target) await deps.router.navigate(target);
    }
    return outcome;
}

/**
 * Outside the source: its landing section. Inside it: the section root when
 * the address names a category or a title, because the replacement gave
 * every category a new id. `null` leaves the address alone.
 */
function routeAfterRefresh(
    item: PlaylistMeta,
    url: string,
    unchanged: boolean
): string[] | null {
    const root = ['/workspace', 'xtreams', item._id];
    const path = url.split(/[?#]/)[0].split('/').filter(Boolean);
    if (path.slice(0, 3).join('/') !== root.join('/').slice(1)) {
        const section = getXtreamContentRoute(item.xtreamContentTypes);
        return [...root, ...(section ? [section] : [])];
    }
    const section = path[3];
    // An unchanged catalog kept its category ids: the address still works.
    return !unchanged &&
        path.length > 4 &&
        ['live', 'vod', 'series'].includes(section)
        ? [...root, section]
        : null;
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
